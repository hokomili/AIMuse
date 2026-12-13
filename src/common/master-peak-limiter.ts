import { z } from 'zod';
import { TRUE_PEAK_ESTIMATE_METHOD } from './mix-analysis';

export const MASTER_PEAK_LIMITER_METHOD = 'AIMuse linked lookahead estimated-peak ceiling v1' as const;
export const MASTER_PEAK_LIMITER_LOOKAHEAD_MS = 5;
export const MASTER_PEAK_LIMITER_RELEASE_MS = 50;
export const MASTER_PEAK_LIMITER_SAFETY_GUARD = 0.000001;
const ceiling = z.number().finite().min(-12).max(0);
export const EnabledMasterPeakLimiterSettingsSchema = z.object({ enabled: z.literal(true), ceilingDbtp: ceiling }).strict();
export const MasterPeakLimiterSettingsSchema = z.discriminatedUnion('enabled', [
  EnabledMasterPeakLimiterSettingsSchema,
  z.object({ enabled: z.literal(false), ceilingDbtp: ceiling.optional() }).strict(),
]);
export type MasterPeakLimiterSettings = z.infer<typeof MasterPeakLimiterSettingsSchema>;
export type EnabledMasterPeakLimiterSettings = z.infer<typeof EnabledMasterPeakLimiterSettingsSchema>;
const safe = z.number().int().nonnegative().safe();
const rate = z.union([z.literal(44100), z.literal(48000), z.literal(96000)]);
const peak = z.object({
  method: z.literal(TRUE_PEAK_ESTIMATE_METHOD), inputSampleRate: rate, oversampling: z.literal(4),
  amplitude: z.number().finite().nonnegative(), dbtp: z.number().finite().nullable(),
}).strict().superRefine((value, context) => {
  if (value.amplitude === 0 ? value.dbtp !== null : value.dbtp === null || Math.abs(value.dbtp - 20 * Math.log10(value.amplitude)) > 1e-7) context.addIssue({ code: 'custom', message: 'Estimated peak amplitude and dBTP must describe the same measurement; silence uses null dBTP.' });
});
const loudness = z.object({
  method: z.literal('ITU-R BS.1770-5 mono/stereo'), integratedLufs: z.number().finite().nullable(),
  samplePeak: z.number().finite().nonnegative(), shortBlockPadded: z.boolean(),
}).strict();
export const MasterPeakLimiterReportSchema = z.object({
  version: z.literal(1), settings: EnabledMasterPeakLimiterSettingsSchema, method: z.literal(MASTER_PEAK_LIMITER_METHOD),
  sampleRate: rate, channels: z.union([z.literal(1), z.literal(2)]), frames: safe,
  lookahead: z.object({ nominalMilliseconds: z.literal(5), frames: safe.positive(), milliseconds: z.number().finite().positive(), detectorFutureFrames: z.literal(11), envelopeFrames: safe.positive() }).strict(),
  release: z.object({ nominalMilliseconds: z.literal(50), frames: safe.positive(), milliseconds: z.number().finite().positive() }).strict(),
  inputPeak: peak, afterDynamicPeak: peak, encodedOutputPeak: peak,
  maximumDynamicGainReductionDb: z.number().finite().nonnegative(), safetyAttenuationDb: z.number().finite().nonnegative(),
  safetyGuardLinear: z.literal(MASTER_PEAK_LIMITER_SAFETY_GUARD), verificationPasses: z.number().int().min(1).max(3),
  safetyPasses: z.number().int().min(0).max(2), outputLoudness: loudness, clippedSamples: z.literal(0),
  targetLufs: z.number().finite(), outputMinusTargetLufs: z.number().finite().nullable(),
}).strict().superRefine((value, context) => {
  const add = (message: string) => context.addIssue({ code: 'custom', message });
  if (value.lookahead.frames !== Math.round(value.sampleRate * 0.005) || value.lookahead.envelopeFrames + value.lookahead.detectorFutureFrames !== value.lookahead.frames
    || Math.abs(value.lookahead.milliseconds - value.lookahead.frames * 1000 / value.sampleRate) > 1e-9) add('Limiter lookahead must retain the safely rounded fixed profile and detector support.');
  if (value.release.frames !== Math.round(value.sampleRate * 0.05) || Math.abs(value.release.milliseconds - value.release.frames * 1000 / value.sampleRate) > 1e-9) add('Limiter release must retain the safely rounded fixed profile.');
  if ([value.inputPeak, value.afterDynamicPeak, value.encodedOutputPeak].some(estimate => estimate.inputSampleRate !== value.sampleRate)) add('Every limiter estimate must use the recorded output rate.');
  if (value.encodedOutputPeak.amplitude > 10 ** (value.settings.ceilingDbtp / 20)) add('The measured encoded output exceeds its configured estimated ceiling.');
  if (value.outputLoudness.samplePeak > value.encodedOutputPeak.amplitude) add('The encoded estimate must retain the actual sample-peak floor.');
  const output = value.outputLoudness.integratedLufs;
  if (output === null ? value.outputMinusTargetLufs !== null : value.outputMinusTargetLufs === null || Math.abs(value.outputMinusTargetLufs - (output - value.targetLufs)) > 1e-7) add('Limiter output shortfall must describe the actual encoded loudness and target.');
  if (value.safetyPasses > value.verificationPasses - 1 || (value.safetyPasses === 0 && value.safetyAttenuationDb !== 0)) add('Safety attenuation and bounded verification counts are inconsistent.');
});
export type MasterPeakLimiterReport = z.infer<typeof MasterPeakLimiterReportSchema>;

/** No new authority: the caller supplies trust, never a request-selected actor. */
export function masterPeakLimiterRequest(value: unknown, trustedHuman: boolean): MasterPeakLimiterSettings | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const request = value as Record<string, unknown>;
  if ('masterPeakLimiter' in request && !Object.hasOwn(request, 'masterPeakLimiter')) throw new Error('Master limiter settings must be an explicit own request field.');
  if (request.masterPeakLimiter === undefined) return undefined;
  if (!trustedHuman) throw new Error('The optional master limiter is available only to the trusted human export action.');
  if (request.kind !== 'master' || (request.format ?? 'wav') !== 'wav') throw new Error('Master limiter settings are only available for master WAV export.');
  const settings = request.masterPeakLimiter;
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)
    || !Object.hasOwn(settings, 'enabled') || ('ceilingDbtp' in settings && !Object.hasOwn(settings, 'ceilingDbtp'))) throw new Error('Use explicit valid master limiter settings.');
  const parsed = MasterPeakLimiterSettingsSchema.safeParse(settings);
  if (!parsed.success) throw new Error('Master limiter settings require explicit enablement and a finite estimated ceiling from -12 through 0 dBTP.');
  return structuredClone(parsed.data);
}
