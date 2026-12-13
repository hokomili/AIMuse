import { z } from 'zod';
import { MAX_SAMPLER_KEY_ZONES } from './sampler-key-zones';
import { SamplerZoneAutomationSchema } from './sampler-zone-automation';

export const SamplerZoneEnvelopeSchema = z.object({ attackSeconds: z.number().finite().min(0).max(5), releaseSeconds: z.number().finite().min(0).max(10), decaySeconds: z.number().finite().min(0).max(10).optional(), sustainLevel: z.number().finite().min(0).max(1).optional() }).strict();

export const SamplerKeyZoneSchema = z.object({
  assetId: z.string().min(1).max(240),
  automation: SamplerZoneAutomationSchema.optional(),
  name: z.string().min(1).max(80).refine(value => value.length <= 80, 'Name exceeds 80 UTF-16 code units.').refine(name => name.trim().length > 0, 'Sampler zone names must include a non-whitespace character.').optional(),
  rootNote: z.number().int().min(0).max(127),
  lowerKey: z.number().int().min(0).max(127),
  upperKey: z.number().int().min(0).max(127),
  lowerVelocity: z.number().finite().min(0).max(1).optional(),
  upperVelocity: z.number().finite().min(0).max(1).optional(),
  gainDb: z.number().finite().min(-48).max(12).optional(),
  tuneSemitones: z.number().finite().min(-48).max(48).optional(),
  envelope: SamplerZoneEnvelopeSchema.optional(),
  sourceStartSample: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
  sourceDurationSamples: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).optional(),
  reverse: z.boolean().optional(),
  loopEnabled: z.boolean().optional(),
  loopCrossfadeSamples: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
}).strict().refine(zone => zone.lowerKey <= zone.upperKey && Math.abs(zone.lowerKey - zone.rootNote) <= 48 && Math.abs(zone.upperKey - zone.rootNote) <= 48, 'Sampler key zones require ordered inclusive keys within 48 semitones of their root.').refine(zone => (zone.lowerVelocity ?? 0) < (zone.upperVelocity ?? 1), 'Sampler velocity bands must be nonempty (lower < upper).').superRefine((zone, context) => {
  const tune = zone.tuneSemitones ?? 0;
  const minimum = Math.max(-48, zone.rootNote - zone.lowerKey - 48), maximum = Math.min(48, zone.rootNote - zone.upperKey + 48);
  if (tune < minimum || tune > maximum) context.addIssue({ code: 'custom', path: ['tuneSemitones'], message: `Tune for keys ${zone.lowerKey}–${zone.upperKey} at root ${zone.rootNote} must be ${minimum}..${maximum} st to keep every mapped key within ±48 semitones before bend.` });
}).refine(zone => zone.sourceDurationSamples === undefined || Number.isSafeInteger((zone.sourceStartSample ?? 0) + zone.sourceDurationSamples), 'Sampler zone source end must be a safe integer.').refine(zone => zone.sourceDurationSamples === undefined || (zone.loopCrossfadeSamples ?? 0) <= Math.floor(zone.sourceDurationSamples / 2), 'Sampler zone loop crossfade must not exceed half the selected source frames.');

export const SamplerInstrumentSchema = z.object({
  assetId: z.string().min(1).max(240),
  rootNote: z.number().int().min(0).max(127),
  keyZones: z.array(SamplerKeyZoneSchema).max(MAX_SAMPLER_KEY_ZONES).optional().refine(zones => {
    const ids = (zones ?? []).flatMap(zone => zone.automation ? [zone.automation.id] : []);
    return new Set(ids).size === ids.length;
  }, 'Sampler zone automation identities must be unique within this device.').refine(zones => {
    const rows = zones ?? [];
    return rows.every((zone, index) => rows.slice(index + 1).every(other => zone.upperKey < other.lowerKey || other.upperKey < zone.lowerKey || (zone.upperVelocity ?? 1) <= (other.lowerVelocity ?? 0) || (other.upperVelocity ?? 1) <= (zone.lowerVelocity ?? 0)));
  }, 'Sampler key zones must be disjoint in key and velocity.'),
  sourceStartSample: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
  sourceDurationSamples: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).optional(),
  reverse: z.boolean().optional(),
  loopEnabled: z.boolean().optional(),
  loopCrossfadeSamples: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional().describe('Linear tail/head overlap in integer source frames; zero/omitted preserves the original loop. At most half the selected source; active overlap shortens each repeat.'),
}).strict().refine(value => value.sourceDurationSamples === undefined || Number.isSafeInteger((value.sourceStartSample ?? 0) + value.sourceDurationSamples), 'Sampler source end must be a safe integer.').refine(value => value.sourceDurationSamples === undefined || (value.loopCrossfadeSamples ?? 0) <= Math.floor(value.sourceDurationSamples / 2), 'Sampler loop crossfade must not exceed half the selected source frames.');
