import { SAMPLER_ZONE_GAIN_RANGE } from '@aimuse/core';
import {
  HumanVariantMidiNoteCreationValueSchema, type HumanVariantMidiNoteCreationValue,
  HumanVariantMidiControlCreationValueSchema, type HumanVariantMidiControlCreationValue,
  HumanVariantMidiPitchBendCreationValueSchema, type HumanVariantMidiPitchBendCreationValue,
  HumanVariantAutomationPointValueSchema, type HumanVariantAutomationPointValue,
} from '../common/human-variants';

export function noteValue(fields: Record<keyof HumanVariantMidiNoteCreationValue, string>): HumanVariantMidiNoteCreationValue | undefined {
  const whole = (text: string) => /^\d+$/.test(text);
  const decimal = (text: string) => /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(text);
  if (!whole(fields.startTick) || !whole(fields.durationTicks) || !whole(fields.pitch) || !whole(fields.channel)
    || !decimal(fields.velocity) || !decimal(fields.releaseVelocity) || !decimal(fields.probability)) return undefined;
  const parsed = HumanVariantMidiNoteCreationValueSchema.safeParse({
    startTick: Number(fields.startTick), durationTicks: Number(fields.durationTicks), pitch: Number(fields.pitch),
    velocity: Number(fields.velocity), releaseVelocity: Number(fields.releaseVelocity), channel: Number(fields.channel), probability: Number(fields.probability),
  });
  return parsed.success ? parsed.data : undefined;
}

export function controlValue(fields: Record<keyof HumanVariantMidiControlCreationValue, string>): HumanVariantMidiControlCreationValue | undefined {
  const whole = (text: string) => /^\d+$/.test(text);
  const decimal = (text: string) => /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(text);
  if (!whole(fields.tick) || !whole(fields.controller) || !whole(fields.channel) || !decimal(fields.value)) return undefined;
  const parsed = HumanVariantMidiControlCreationValueSchema.safeParse({
    tick: Number(fields.tick), controller: Number(fields.controller), value: Number(fields.value), channel: Number(fields.channel),
  });
  return parsed.success ? parsed.data : undefined;
}

export function pitchBendValue(fields: Record<keyof HumanVariantMidiPitchBendCreationValue, string>): HumanVariantMidiPitchBendCreationValue | undefined {
  const whole = (text: string) => /^\d+$/.test(text);
  const decimal = (text: string) => /^-?(?:\d+(?:\.\d*)?|\.\d+)$/.test(text);
  if (!whole(fields.tick) || !whole(fields.channel) || !decimal(fields.value)) return undefined;
  const parsed = HumanVariantMidiPitchBendCreationValueSchema.safeParse({
    tick: Number(fields.tick), value: Number(fields.value), channel: Number(fields.channel),
  });
  return parsed.success ? parsed.data : undefined;
}

export function plainDecimal(value: number): string {
  if (value < 0) return '-' + plainDecimal(-value);
  const [mantissa, exponent] = String(value).split('e');
  if (exponent === undefined) return mantissa;
  const [whole, fraction = ''] = mantissa.split('.'), digits = whole + fraction, position = whole.length + Number(exponent);
  if (position <= 0) return '0.' + '0'.repeat(-position) + digits;
  return position >= digits.length ? digits + '0'.repeat(position - digits.length) : digits.slice(0, position) + '.' + digits.slice(position);
}
export function initialFields(point: HumanVariantAutomationPointValue, scoped = false): Record<keyof HumanVariantAutomationPointValue, string> {
  return { tick: String(point.tick), value: plainDecimal(scoped ? SAMPLER_ZONE_GAIN_RANGE.min + point.value * (SAMPLER_ZONE_GAIN_RANGE.max - SAMPLER_ZONE_GAIN_RANGE.min) : point.value), curve: point.curve, tension: point.tension === undefined ? '' : plainDecimal(point.tension) };
}
export function automationPointValue(fields: Record<keyof HumanVariantAutomationPointValue, string>, original?: HumanVariantAutomationPointValue, scoped = false): HumanVariantAutomationPointValue | undefined {
  const decimal = (text: string) => /^-?(?:\d+(?:\.\d*)?|\.\d+)$/.test(text);
  if (!/^\d+$/.test(fields.tick) || !decimal(fields.value) || fields.tension !== '' && !decimal(fields.tension)) return undefined;
  const entered = Number(fields.value), { min, max } = SAMPLER_ZONE_GAIN_RANGE;
  if (scoped && (entered < min || entered > max)) return undefined;
  // A tick/curve/tension edit keeps the exact stored value without a dB roundtrip.
  const untouched = scoped && original && fields.value === initialFields(original, true).value;
  const value = untouched && original ? original.value : scoped ? (entered - min) / (max - min) : entered;
  const tension = scoped && original && fields.tension === initialFields(original, true).tension ? original.tension : fields.tension === '' ? undefined : Number(fields.tension);
  const parsed = HumanVariantAutomationPointValueSchema.safeParse({ tick: Number(fields.tick), value, curve: fields.curve, ...(tension === undefined ? {} : { tension }) });
  return parsed.success ? parsed.data : undefined;
}
