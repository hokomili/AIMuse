import { AIMuseProjectSchema, type Device, type DeviceParameter } from '@aimuse/core';
import { z } from 'zod';

const recordedDeviceFields = AIMuseProjectSchema.shape.devices.valueType.shape;
const recordedParameterFields = recordedDeviceFields.parameters.valueType.shape;
export const HumanVariantDeviceChangeKindSchema = z.enum(['unchanged', 'added', 'removed', 'changed']);
export type HumanVariantDeviceChangeKind = z.infer<typeof HumanVariantDeviceChangeKindSchema>;
export const HumanVariantDeviceValuesSchema = z.object({
  name: z.string(), trackId: z.string(), format: recordedDeviceFields.format, builtinKind: recordedDeviceFields.builtinKind,
}).strict();
export type HumanVariantDeviceValues = z.infer<typeof HumanVariantDeviceValuesSchema>;
export const HumanVariantDeviceStateValuesSchema = z.object({
  bypassed: recordedDeviceFields.bypassed, degraded: recordedDeviceFields.degraded, latencySamples: recordedDeviceFields.latencySamples,
}).strict();
export type HumanVariantDeviceStateValues = z.infer<typeof HumanVariantDeviceStateValuesSchema>;
export const HumanVariantDeviceStateFramesSchema = z.object({
  base: HumanVariantDeviceStateValuesSchema.nullable(), main: HumanVariantDeviceStateValuesSchema.nullable(), variant: HumanVariantDeviceStateValuesSchema.nullable(),
}).strict();
export type HumanVariantDeviceStateFrames = z.infer<typeof HumanVariantDeviceStateFramesSchema>;
export const HumanVariantDeviceParameterValuesSchema = z.object({
  id: z.string(), name: z.string(), value: recordedParameterFields.value, defaultValue: recordedParameterFields.defaultValue,
  min: recordedParameterFields.min, max: recordedParameterFields.max, unit: z.string().optional(), automatable: recordedParameterFields.automatable,
}).strict();
export type HumanVariantDeviceParameterValues = z.infer<typeof HumanVariantDeviceParameterValuesSchema>;
export const HumanVariantDeviceParameterRowSchema = z.object({
  parameterId: z.string(),
  values: z.object({ base: HumanVariantDeviceParameterValuesSchema.nullable(), main: HumanVariantDeviceParameterValuesSchema.nullable(), variant: HumanVariantDeviceParameterValuesSchema.nullable() }).strict(),
}).strict();
export type HumanVariantDeviceParameterRow = z.infer<typeof HumanVariantDeviceParameterRowSchema>;
export const HumanVariantDeviceParametersSchema = z.object({
  presence: z.object({ base: z.boolean(), main: z.boolean(), variant: z.boolean() }).strict(), rows: z.array(HumanVariantDeviceParameterRowSchema),
}).strict();
export type HumanVariantDeviceParameters = z.infer<typeof HumanVariantDeviceParametersSchema>;
export const HumanVariantDeviceChangeSchema = z.object({
  deviceId: z.string(), branchChange: HumanVariantDeviceChangeKindSchema, mainChange: HumanVariantDeviceChangeKindSchema, conflict: z.boolean(),
  values: z.object({ base: HumanVariantDeviceValuesSchema.nullable(), main: HumanVariantDeviceValuesSchema.nullable(), variant: HumanVariantDeviceValuesSchema.nullable() }).strict(),
  state: HumanVariantDeviceStateFramesSchema.optional(), parameters: HumanVariantDeviceParametersSchema.optional(),
}).strict();
export type HumanVariantDeviceChange = z.infer<typeof HumanVariantDeviceChangeSchema>;

function ownDevice(devices: Record<string, Device>, id: string): Device | undefined { return Object.prototype.hasOwnProperty.call(devices, id) ? devices[id] : undefined; }
function recordedValues(device: Device | undefined): HumanVariantDeviceValues | null { return device ? { name: device.name, trackId: device.trackId, format: device.format, ...(device.builtinKind === undefined ? {} : { builtinKind: device.builtinKind }) } : null; }
function recordedState(device: Device | undefined): HumanVariantDeviceStateValues | null { return device ? { bypassed: device.bypassed, degraded: device.degraded, latencySamples: device.latencySamples } : null; }
function ownParameter(device: Device | undefined, id: string): DeviceParameter | undefined { return device && Object.prototype.hasOwnProperty.call(device.parameters, id) ? device.parameters[id] : undefined; }
function recordedParameter(parameter: DeviceParameter | undefined): HumanVariantDeviceParameterValues | null { return parameter ? { id: parameter.id, name: parameter.name, value: parameter.value, defaultValue: parameter.defaultValue, min: parameter.min, max: parameter.max, ...(parameter.unit === undefined ? {} : { unit: parameter.unit }), automatable: parameter.automatable } : null; }
function recordedParameters(base: Device | undefined, main: Device | undefined, variant: Device | undefined): HumanVariantDeviceParameters {
  const rows = [...new Set([...Object.keys(base?.parameters ?? {}), ...Object.keys(main?.parameters ?? {}), ...Object.keys(variant?.parameters ?? {})])].map(parameterId => ({ parameterId, values: { base: recordedParameter(ownParameter(base, parameterId)), main: recordedParameter(ownParameter(main, parameterId)), variant: recordedParameter(ownParameter(variant, parameterId)) } }));
  return { presence: { base: base !== undefined, main: main !== undefined, variant: variant !== undefined }, rows };
}

/** Whole-device flags use the service comparator; captured identity does not select merge rules. */
export function buildHumanVariantDeviceChanges(base: Record<string, Device>, main: Record<string, Device>, variant: Record<string, Device>, sameContent: (left: unknown, right: unknown) => boolean): HumanVariantDeviceChange[] {
  const change = (before: Device | undefined, after: Device | undefined): HumanVariantDeviceChangeKind => sameContent(before, after) ? 'unchanged' : before === undefined ? 'added' : after === undefined ? 'removed' : 'changed';
  const rows: HumanVariantDeviceChange[] = [];
  for (const deviceId of new Set([...Object.keys(base), ...Object.keys(main), ...Object.keys(variant)])) {
    const original = ownDevice(base, deviceId); const current = ownDevice(main, deviceId); const proposed = ownDevice(variant, deviceId);
    const branchChange = change(original, proposed); const mainChange = change(original, current);
    if (branchChange === 'unchanged' && mainChange === 'unchanged') continue;
    const state = { base: recordedState(original), main: recordedState(current), variant: recordedState(proposed) };
    const stateChanged = !sameContent(state.base, state.main) || !sameContent(state.base, state.variant);
    const parametersChanged = !sameContent(original?.parameters, current?.parameters) || !sameContent(original?.parameters, proposed?.parameters);
    const parameters = parametersChanged ? recordedParameters(original, current, proposed) : undefined;
    rows.push({ deviceId, branchChange, mainChange, conflict: branchChange !== 'unchanged' && mainChange !== 'unchanged' && !sameContent(current, proposed), values: { base: recordedValues(original), main: recordedValues(current), variant: recordedValues(proposed) }, ...(stateChanged ? { state } : {}), ...(parameters ? { parameters } : {}) });
  }
  return rows;
}
