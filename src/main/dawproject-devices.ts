import type { Device, Id, Track } from '@aimuse/core';
import { dawStatePath } from './dawproject-paths';

type Omit = (kind: string, sourceId: Id, description: string, data: unknown) => void;

/** Descriptor transfer does not infer a plug-in parameter identity or value unit. */
export function dawDeviceXml(device: Device, track: Track, xml: (value: string) => string, id: () => string, omit: Omit): string {
  if (device.format === 'builtin' || device.format === 'missing') {
    if (device.drumRack) omit('drum-rack-instrument', device.id, `${track.name}: ${device.name} pad settings are retained in this report but are not mapped; sample bytes are omitted unless used by an audio clip. Export WAV stems to preserve its sound.`, { drumRack: device.drumRack, parameters: device.parameters, bypassed: device.bypassed });
    if (device.sampler) omit('sampler-instrument', device.id, `${track.name}: ${device.name} settings are retained in this report but are not mapped; sample bytes are omitted unless used by an audio clip. Export WAV stems to preserve its sound.`, { sampler: device.sampler, parameters: device.parameters, bypassed: device.bypassed });
    omit('device', device.id, `${track.name}: ${device.name} is not portable; the complete original device is retained in fallback-report.json. Audio rendering supports only the documented subset; unsupported processing must be rendered externally and imported as WAV to preserve its sound.`, device);
    return '';
  }
  if (Object.keys(device.parameters).length || device.pluginHash !== undefined || device.presetName !== undefined || device.latencySamples !== 0 || device.builtinKind !== undefined || device.soundfont || device.sampler || device.drumRack) {
    omit('device-details', device.id, `${track.name}: ${device.name} parameter values and AIMuse device details are not mapped; the complete original device is retained in fallback-report.json. Passive descriptor/state transfer does not infer parameter IDs or units.`, device);
  }
  const element = device.format === 'clap' ? 'ClapPlugin' : 'Vst3Plugin';
  const vendor = device.vendor !== undefined ? ` deviceVendor="${xml(device.vendor)}"` : '';
  const version = device.pluginVersion !== undefined ? ` pluginVersion="${xml(device.pluginVersion)}"` : '';
  return `<${element} deviceID="${xml(device.pluginId ?? '')}" deviceName="${xml(device.name)}" deviceRole="${track.kind === 'instrument' ? 'instrument' : 'audioFX'}"${vendor}${version} loaded="${!device.degraded}" id="${id()}" name="${xml(device.name)}"><Parameters/><Enabled value="${!device.bypassed}" id="${id()}" name="On/Off"/>${device.stateAssetId ? `<State path="${dawStatePath(device.stateAssetId)}"/>` : ''}</${element}>`;
}
