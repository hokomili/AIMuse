import { SamplerInstrumentSchema, SamplerZoneEnvelopeSchema, SamplerZoneAutomationSchema, samplerKeyZoneForKey, samplerSourceIds, ticksToSamples, type AIMuseProject, type Device, type MidiClip, type SamplerInstrument, type SamplerKeyZone } from '@aimuse/core';
import { UnsupportedAudioRenderError } from './audio-render-error';
import { createSynthEnvelope } from './render-envelope';
import { createAutomatedSamplerEnvelope } from './sampler-envelope';
import type { DeviceAutomationContext } from './render-automation';
import { sustainNoteOff } from './midi-sustain';
import { gainFromDb, parameter, sampleInterpolator, sampleReaderInterpolator, type Stereo } from './render-dsp';
import { readRenderWav } from './render-wav-source';
import { WavPcmBankBudget } from './wav-source-capacity';
import type { DecodedWav } from './wav';
import { orderedMidiBends, orderedMidiControls } from '../common/midi-event-order';

export async function loadSampler(project: AIMuseProject, device: Device): Promise<DecodedWav> {
  const asset = device.sampler && project.assets[device.sampler.assetId];
  if (!asset || !['audio', 'audition'].includes(asset.kind)) throw new UnsupportedAudioRenderError(`${device.name}: choose an imported WAV sample before rendering.`);
  if (!SamplerInstrumentSchema.safeParse(device.sampler).success) throw new UnsupportedAudioRenderError(`${device.name}: invalid Sampler source settings.`);
  if (device.sampler!.keyZones?.length) throw new UnsupportedAudioRenderError(`${device.name}: configured Sampler key zones require a loaded sample bank.`);
  const source = await readRenderWav(project, asset, 256 * 1024 * 1024);
  if (!source.frames || source.data.some(channel => channel.some(value => !Number.isFinite(value)))) throw new Error(`${asset.name}: Sampler requires nonempty finite WAV samples.`);
  validateBaseSource(device, source, asset.name);
  return source;
}

function validateBaseSource(device: Device, source: DecodedWav, name: string): void {
  const start = device.sampler!.sourceStartSample ?? 0;
  const duration = device.sampler!.sourceDurationSamples ?? source.frames - start;
  if (start >= source.frames || duration > source.frames - start) throw new Error(`${name}: Sampler source range exceeds the WAV's ${source.frames} frames.`);
  if ((device.sampler!.loopCrossfadeSamples ?? 0) > Math.floor(duration / 2)) throw new Error(`${name}: Sampler loop crossfade exceeds half the selected ${duration} frames.`);
}

function zoneSampler(zone: SamplerKeyZone): SamplerInstrument {
  return { assetId: zone.assetId, rootNote: zone.rootNote, ...(zone.sourceStartSample === undefined ? {} : { sourceStartSample: zone.sourceStartSample }), ...(zone.sourceDurationSamples === undefined ? {} : { sourceDurationSamples: zone.sourceDurationSamples }), ...(zone.reverse === undefined ? {} : { reverse: zone.reverse }), ...(zone.loopEnabled === undefined ? {} : { loopEnabled: zone.loopEnabled }), ...(zone.loopCrossfadeSamples === undefined ? {} : { loopCrossfadeSamples: zone.loopCrossfadeSamples }) };
}
function validateZoneRegions(project: AIMuseProject, device: Device, settings: SamplerInstrument, sources: Map<string, DecodedWav>): void {
  for (const [index, zone] of (settings.keyZones ?? []).entries()) {
    if (zone.sourceStartSample === undefined && zone.sourceDurationSamples === undefined && zone.reverse !== true && zone.loopEnabled !== true && (zone.loopCrossfadeSamples ?? 0) === 0) continue;
    const source = sources.get(zone.assetId);
    if (!source) throw new UnsupportedAudioRenderError(`${device.name}: configured Sampler zone source was not loaded.`);
    validateBaseSource({ ...device, sampler: zoneSampler(zone) }, source, `${project.assets[zone.assetId]?.name ?? device.name} · zone ${index + 1}`);
  }
}

export interface SamplerBank { settings: SamplerInstrument; sources: Map<string, DecodedWav> }
export async function loadSamplerBank(project: AIMuseProject, device: Device): Promise<SamplerBank> {
  if (!device.sampler?.keyZones?.length) {
    const source = await loadSampler(project, device);
    return { settings: device.sampler!, sources: new Map([[device.sampler!.assetId, source]]) };
  }
  if (!SamplerInstrumentSchema.safeParse(device.sampler).success) throw new UnsupportedAudioRenderError(`${device.name}: invalid Sampler source settings.`);
  const settings = device.sampler, assets = [...new Set(samplerSourceIds(settings))].map(id => project.assets[id]), limit = 256 * 1024 * 1024;
  if (assets.some(asset => !asset || !['audio', 'audition'].includes(asset.kind) || !Number.isSafeInteger(asset.byteLength) || asset.byteLength < 0)) throw new Error(`${device.name}: a Sampler source references invalid audio media.`);
  if (assets.reduce((sum, asset) => sum + asset.byteLength, 0) > limit) throw new Error(`${device.name}: distinct Sampler WAV sources exceed the combined 256 MiB limit.`);
  const sources = new Map<string, DecodedWav>(), pcmBudget = new WavPcmBankBudget();
  for (const asset of assets) {
    const source = await readRenderWav(project, asset, limit, pcmBudget);
    if (!source.frames || source.data.some(channel => channel.some(value => !Number.isFinite(value)))) throw new Error(`${asset.name}: Sampler requires nonempty finite WAV samples.`);
    if (asset.id === settings.assetId) validateBaseSource(device, source, asset.name);
    sources.set(asset.id, source);
  }
  validateZoneRegions(project, device, settings, sources);
  return { settings, sources };
}

/** Select once by authored MIDI key/velocity; optional static zone times override the shared envelope. */
export function renderSamplerBankClip(project: AIMuseProject, clip: MidiClip, data: Stereo, device: Device, bank: SamplerBank, fade: (frame: number) => number, automation?: DeviceAutomationContext): void {
  const settings = bank.settings;
  if (!settings.keyZones?.length) { renderSamplerClip(project, clip, data, device, bank.sources.get(settings.assetId)!, fade, automation); return; }
  if (!SamplerInstrumentSchema.safeParse(settings).success) throw new UnsupportedAudioRenderError(`${device.name}: invalid Sampler source settings.`);
  validateZoneRegions(project, device, settings, bank.sources);
  const base = { ...settings }; delete base.keyZones;
  const groups = new Map<SamplerKeyZone | undefined, MidiClip['notes']>();
  for (const note of Object.values(clip.notes)) {
    const zone = note.velocity && note.probability ? samplerKeyZoneForKey(settings, note.pitch, note.velocity) : undefined;
    const mapped = groups.get(zone) ?? {}; mapped[note.id] = note; groups.set(zone, mapped);
  }
  // Prepare channel controllers once per zone/root (at most seventeen groups),
  // preserving first-note group order independently of descriptor array order.
  // Empty clips still validate controllers through the existing voice renderer.
  if (!groups.size) groups.set(undefined, {});
  for (const [zone, mapped] of groups) {
    const sampler = zone ? zoneSampler(zone) : base;
    const source = bank.sources.get(sampler.assetId);
    if (!source) throw new UnsupportedAudioRenderError(`${device.name}: configured Sampler source was not loaded.`);
    renderSamplerClip(project, { ...clip, notes: mapped, noteOrder: clip.noteOrder.filter(id => mapped[id]) }, data, { ...device, sampler }, source, fade, automation, undefined, zone);
  }
}

/** First traversal keeps its prefix; subsequent periods skip the overlapped head.
 * Reverse is applied to both sides in played order. No selected-region copy or
 * per-tap allocation is needed, and fresh voices have silence before frame zero.
 */
function crossfadedLoopReader(start: number, length: number, overlap: number, reverse: boolean): (source: Float32Array, frame: number) => number {
  return (source, frame) => {
    if (frame < 0) return 0;
    const position = frame < length ? frame : overlap + (frame - length) % (length - overlap);
    const tail = source[reverse ? start + length - 1 - position : start + position];
    if (position < length - overlap) return tail;
    const headPosition = position - (length - overlap); const weight = (headPosition + 1) / overlap;
    const head = source[reverse ? start + length - 1 - headPosition : start + headPosition];
    return tail * (1 - weight) + head * weight;
  };
}

/** Internal exclusive frame cap, used by a Drum Rack track's choke plan. */
export type SamplerVoiceEnd = (noteId: string, cycleStartTick: number) => number | undefined;

/** One sample voice per MIDI note; clip loops retrigger the source/envelope. */
export function renderSamplerClip(project: AIMuseProject, clip: MidiClip, data: Stereo, device: Device, source: DecodedWav, fade: (frame: number) => number, automation?: DeviceAutomationContext, voiceEnd?: SamplerVoiceEnd, zoneAdjustments?: Pick<SamplerKeyZone, 'gainDb' | 'tuneSemitones' | 'envelope' | 'automation'>): void {
  const settings = device.sampler!; const rate = project.settings.sampleRate;
  if (settings.keyZones?.length) throw new UnsupportedAudioRenderError(`${device.name}: configured Sampler key zones require a loaded sample bank.`);
  const zoneGain = zoneAdjustments?.gainDb ?? 0, zoneTune = zoneAdjustments?.tuneSemitones ?? 0;
  if (!Number.isFinite(zoneGain) || zoneGain < -48 || zoneGain > 12 || !Number.isFinite(zoneTune) || Math.abs(zoneTune) > 48) throw new UnsupportedAudioRenderError(`${device.name}: zone Level must be -48..12 dB and Tune -48..48 st.`);
  if (zoneAdjustments?.envelope !== undefined && !SamplerZoneEnvelopeSchema.safeParse(zoneAdjustments.envelope).success) throw new UnsupportedAudioRenderError(`${device.name}: zone envelope requires finite Attack 0..5 s/Release 0..10 s, with optional Decay 0..10 s/Sustain 0..1.`);
  if (zoneAdjustments?.automation !== undefined && !SamplerZoneAutomationSchema.safeParse(zoneAdjustments.automation).success) throw new UnsupportedAudioRenderError(`${device.name}: invalid zone gain automation identity or opt-in.`);
  const sourceStart = settings.sourceStartSample ?? 0;
  const sourceLength = settings.sourceDurationSamples ?? source.frames - sourceStart;
  const overlap = settings.loopEnabled ? settings.loopCrossfadeSamples ?? 0 : 0;
  const readLoopFrame = overlap > 0 ? crossfadedLoopReader(sourceStart, sourceLength, overlap, settings.reverse ?? false) : undefined;
  const notes = Object.values(clip.notes);
  for (const event of Object.values(clip.controls)) if (![7, 11, 64].includes(event.controller)) throw new UnsupportedAudioRenderError(`${clip.name}: Sampler supports CC7, CC11 and CC64; controller ${event.controller} is unavailable.`);
  const controls = orderedMidiControls(clip); const bends = orderedMidiBends(clip);
  const noteOff = sustainNoteOff(clip);
  for (const note of notes) {
    if (note.probability > 0 && note.probability < 1) throw new UnsupportedAudioRenderError(`${clip.name}: fractional note probability is unavailable.`);
    if (note.probability && note.velocity && Math.abs(note.pitch - settings.rootNote) > 48) throw new UnsupportedAudioRenderError(`${clip.name}: Sampler notes must be within 48 semitones of the root note, before pitch bend.`);
    if (note.probability && note.velocity && Math.abs(note.pitch - settings.rootNote + zoneTune) > 48) throw new UnsupportedAudioRenderError(`${clip.name}: tuned Sampler notes must remain within 48 semitones of the root note, before pitch bend.`);
  }
  const length = clip.loopEnabled ? clip.loopLengthTicks! : clip.durationTicks;
  const staticGain = parameter(device, 'gain', 0); const { gain: readGain, attack: sharedAttack, release: sharedRelease } = automation?.readers ?? {};
  const readZoneGain = zoneAdjustments?.automation?.gain ? automation?.zoneGains?.get(zoneAdjustments.automation.id) : undefined;
  const readAttack = zoneAdjustments?.envelope ? undefined : sharedAttack;
  const readRelease = zoneAdjustments?.envelope ? undefined : sharedRelease;
  let gainDb = staticGain, activeZoneGain = zoneGain; let gain = gainFromDb(clip.gainDb + gainDb + zoneGain);
  const attack = zoneAdjustments?.envelope?.attackSeconds ?? parameter(device, 'attack', 0.005); const release = zoneAdjustments?.envelope?.releaseSeconds ?? parameter(device, 'release', 0.2);
  for (let offset = 0; offset < clip.durationTicks; offset += length) {
    const base = clip.startTick + offset;
    if (ticksToSamples(project, base) >= data[0].length) break;
    const endTick = Math.min(base + length, clip.startTick + clip.durationTicks);
    const cycleEnd = Math.min(data[0].length, ticksToSamples(project, endTick));
    for (const note of notes) {
      if (!note.probability || !note.velocity || note.startTick >= endTick - base) continue;
      const start = ticksToSamples(project, base + note.startTick);
      const off = ticksToSamples(project, base + noteOff(note, endTick - base));
      let end = Math.min(cycleEnd, off + Math.ceil(Math.max(1, (readRelease ? 10 : release) * rate)));
      if (voiceEnd) end = Math.min(end, voiceEnd(note.id, base) ?? end);
      const envelope = createSynthEnvelope(rate, { attack, decay: zoneAdjustments?.envelope?.decaySeconds ?? 0, sustain: zoneAdjustments?.envelope?.sustainLevel ?? 1, release }, off - start);
      const automatedEnvelope = readAttack || readRelease ? createAutomatedSamplerEnvelope(rate, off - start) : undefined;
      const events = [...controls.filter(event => event.channel === note.channel && event.controller !== 64).map(event => ({ frame: ticksToSamples(project, base + event.tick), kind: event.controller, value: event.value })), ...bends.filter(event => event.channel === note.channel).map(event => ({ frame: ticksToSamples(project, base + event.tick), kind: -1, value: event.value }))].sort((a, b) => a.frame - b.frame);
      let eventIndex = 0; let volume = 1; let expression = 1; let bend = 0; let position = 0;
      let previousStep = NaN; let segmentFrame = start; let segmentPosition = 0; let interpolate: ReturnType<typeof sampleInterpolator>; let interpolateLoop: ReturnType<typeof sampleReaderInterpolator> | undefined;
      for (let frame = start; frame < end && (settings.loopEnabled || position < sourceLength); frame++) {
        const tick = automation ? automation.tickAt(frame) : 0;
        const currentGain = readGain?.(frame, tick) ?? staticGain, currentZoneGain = readZoneGain?.(frame, tick) ?? zoneGain;
        if (currentGain !== gainDb || currentZoneGain !== activeZoneGain) { gainDb = currentGain; activeZoneGain = currentZoneGain; gain = gainFromDb(clip.gainDb + gainDb + activeZoneGain); }
        const amplitude = automatedEnvelope ? automatedEnvelope(frame - start, readAttack?.(frame, tick) ?? attack, readRelease?.(frame, tick) ?? release) : envelope(frame - start);
        if (frame >= off && amplitude === 0) break;
        while (eventIndex < events.length && events[eventIndex].frame <= frame) { const event = events[eventIndex++]; if (event.kind === 7) volume = event.value; else if (event.kind === 11) expression = event.value; else bend = event.value; }
        const step = source.sampleRate / rate * 2 ** ((note.pitch - settings.rootNote + zoneTune + bend * 2) / 12);
        if (step !== previousStep) {
          if (readLoopFrame) interpolateLoop = sampleReaderInterpolator(step, readLoopFrame); else interpolate = sampleInterpolator(step);
          previousStep = step; segmentFrame = frame; segmentPosition = position;
        }
        // Derive each position within a constant-pitch segment. Repeatedly adding
        // a fractional step can drift and render an extra frame at source EOF.
        position = segmentPosition + (frame - segmentFrame) * step;
        if (!settings.loopEnabled && position >= sourceLength) break;
        const sourcePosition = sourceStart + (settings.loopEnabled ? position % sourceLength : position);
        const level = gain * note.velocity * volume * expression * amplitude * fade(frame);
        for (let channel = 0; channel < 2; channel++) {
          const samples = source.data[Math.min(channel, source.channels - 1)];
          const value = interpolateLoop ? interpolateLoop(samples, position) : interpolate!(samples, sourcePosition, sourceStart, sourceStart + sourceLength, settings.reverse, settings.loopEnabled);
          data[channel][frame] += value * level;
        }
        position = segmentPosition + (frame - segmentFrame + 1) * step;
      }
    }
  }
}
