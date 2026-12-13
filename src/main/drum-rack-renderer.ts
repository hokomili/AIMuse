import { DrumRackInstrumentSchema, drumPadLayerForVelocity, drumPadSourceIds, type AIMuseProject, type Device, type DrumRackPad, type MidiClip } from '@aimuse/core';
import { UnsupportedAudioRenderError } from './audio-render-error';
import { parameter, type Stereo } from './render-dsp';
import { readRenderWav } from './render-wav-source';
import { WavPcmBankBudget } from './wav-source-capacity';
import { renderSamplerClip, type SamplerVoiceEnd } from './sampler-renderer';
import type { DecodedWav } from './wav';
import type { DeviceAutomationContext } from './render-automation';

export interface DrumRackBank { pads: DrumRackPad[]; sources: Map<string, DecodedWav> }
export async function loadDrumRack(project: AIMuseProject, device: Device): Promise<DrumRackBank> {
  if (!device.drumRack) throw new UnsupportedAudioRenderError(`${device.name}: assign at least one imported WAV pad before rendering.`);
  if (!DrumRackInstrumentSchema.safeParse(device.drumRack).success) throw new UnsupportedAudioRenderError(`${device.name}: invalid Drum Rack settings.`);
  if (!device.drumRack.pads.length) throw new UnsupportedAudioRenderError(`${device.name}: assign at least one imported WAV pad before rendering.`);
  const assets = [...new Set(device.drumRack.pads.flatMap(drumPadSourceIds))].map(id => project.assets[id]);
  const limit = 256 * 1024 * 1024;
  if (assets.some(asset => !asset || !['audio', 'audition'].includes(asset.kind) || !Number.isSafeInteger(asset.byteLength) || asset.byteLength < 0)) throw new Error(`${device.name}: a Drum Rack pad references invalid audio media.`);
  if (assets.reduce((sum, asset) => sum + asset.byteLength, 0) > limit) throw new Error(`${device.name}: distinct Drum Rack WAV sources exceed the combined 256 MiB limit.`);
  const sources = new Map<string, DecodedWav>(), pcmBudget = new WavPcmBankBudget();
  for (const asset of assets) {
    const decoded = await readRenderWav(project, asset, limit, pcmBudget);
    if (!decoded.frames || decoded.data.some(channel => channel.some(value => !Number.isFinite(value)))) throw new Error(`${asset.name}: Drum Rack requires nonempty finite WAV samples.`);
    sources.set(asset.id, decoded);
  }
  return { pads: [...device.drumRack.pads].sort((a, b) => a.note - b.note), sources };
}

/** Pads play tuned complete one-shots; note-off does not shorten them. */
export function renderDrumRackClip(project: AIMuseProject, clip: MidiClip, data: Stereo, device: Device, bank: DrumRackBank, fade: (frame: number) => number, warnings: Set<string>, automation?: DeviceAutomationContext, voiceEnd?: SamplerVoiceEnd): void {
  if (!DrumRackInstrumentSchema.safeParse({ pads: bank.pads }).success) throw new UnsupportedAudioRenderError(`${device.name}: invalid Drum Rack settings.`);
  for (const event of Object.values(clip.controls)) if (![7, 11].includes(event.controller)) throw new UnsupportedAudioRenderError(`${clip.name}: Drum Rack supports CC7/CC11; controller ${event.controller} is unavailable.`);
  const notes = Object.values(clip.notes);
  for (const note of notes) {
    if (note.probability > 0 && note.probability < 1) throw new UnsupportedAudioRenderError(`${clip.name}: fractional note probability is unavailable.`);
    if (note.velocity && note.probability && !bank.pads.some(pad => pad.note === note.pitch)) warnings.add(`${clip.name}: unmapped Drum Rack note ${note.pitch} is silent.`);
  }
  const value = (id: string, amount: number) => ({ id, name: id, value: amount, defaultValue: amount, min: amount, max: amount, automatable: false });
  for (const pad of bank.pads) {
    const selected = notes.filter(note => note.pitch === pad.note); if (!selected.length) continue;
    // This private voice pitch applies bounded pad tuning before channel bend;
    // stored MIDI pitches remain the original integer pad trigger identities.
    const groups = new Map<string, { assetId: string; layerGain: number; notes: MidiClip['notes'] }>();
    for (const note of selected) {
      const layer = note.velocity && note.probability ? drumPadLayerForVelocity(pad, note.velocity) : undefined;
      const assetId = layer?.assetId ?? pad.assetId, layerGain = layer?.gainDb ?? 0, layerTune = layer?.tuneSemitones ?? 0;
      const key = JSON.stringify([assetId, layerGain, layerTune]);
      const group = groups.get(key) ?? { assetId, layerGain, notes: {} };
      group.notes[note.id] = { ...note, pitch: 60 + ((pad.tuneSemitones ?? 0) + layerTune), durationTicks: clip.durationTicks };
      groups.set(key, group);
    }
    const readGain = automation?.readers.gain;
    // Automation replaces only the rack gain. Retain pad/layer balance and the static
    // combined-gain fallback before the first point; never automate the envelope.
    for (const { assetId, layerGain, notes: mapped } of groups.values()) {
      const gainDb = (pad.gainDb ?? 0) + layerGain;
      const padAutomation: DeviceAutomationContext | undefined = readGain ? { tickAt: automation!.tickAt, readers: { gain: (frame, tick) => { const gain = readGain(frame, tick); return gain === undefined ? undefined : gain + gainDb; } } } : undefined;
      const instrument: Device = { ...device, builtinKind: 'sampler', drumRack: undefined, sampler: { assetId, rootNote: 60 }, parameters: { gain: value('gain', parameter(device, 'gain', 0) + gainDb), attack: value('attack', 0), release: value('release', 0) } };
      renderSamplerClip(project, { ...clip, notes: mapped, noteOrder: clip.noteOrder.filter(id => mapped[id]) }, data, instrument, bank.sources.get(assetId)!, fade, padAutomation, voiceEnd);
    }
  }
}
