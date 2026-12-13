import { allocateRenderStereo, copyRenderStereo, RenderPcmBudget, type OwnedRenderStereo } from './render-pcm-capacity';
import { createAudioCompPlaybackPlan, type AudioContributionGate } from './audio-comp-playback';
import { loadSoundFont } from './soundfont-bank';
import { renderSoundFontClip } from './soundfont-renderer';
import { readRenderWav } from './render-wav-source';
import { loadSamplerBank, renderSamplerBankClip } from './sampler-renderer';
import { loadDrumRack, renderDrumRackClip } from './drum-rack-renderer';
import { createDrumChokePlan } from './drum-rack-choke';
import { ticksToSamples, samplesToTicks, type AIMuseProject, type AudioClip, type Clip, type Device, type Fade, type Id, type MidiClip, type Track } from '@aimuse/core';
import { RENDERED_BUILTINS } from '../common/render-capabilities';
import { atomicWriteFile } from './persistence';
import { UnsupportedAudioRenderError } from './audio-render-error';
import { encodeFloat32Wav } from './wav';
import { encodePreview } from './edit-preview';
import { gainFromDb, lowPass, parameter, processDevice, sampleInterpolator, type Stereo } from './render-dsp';
import { applyTrackFader } from './track-fader';
import { renderAutomation, type DeviceAutomationContext } from './render-automation';
import { DEVICE_AUTOMATION_RANGES } from '../common/device-automation-parameters';
import type { MixAnalysis, RenderedTrackLevels } from '../common/mix-analysis';
import { measureLoudness } from './loudness';
import { estimateTruePeak } from './true-peak';
import { renderedLevels, waveformPeaks } from './rendered-levels';
import { renderNodeKey, renderRouting } from './render-routing';
import { mixPlaybackMetronome } from './metronome';
import { oscillatorSample } from './render-oscillator';
import { createSynthEnvelope } from './render-envelope';
import { createAutomatedSynthFilter } from './synth-filter';
import { createAutomatedSynthEnvelope } from './synth-envelope-automation';
import { sustainNoteOff } from './midi-sustain';
import { orderedMidiBends, orderedMidiControls } from '../common/midi-event-order';
import type { SynthWaveform } from '@aimuse/core';
import { SYNTH_SECOND_OSCILLATOR_RANGES } from '../../packages/core/src/synth-parameters';
export { applyTrackFader } from './track-fader';

export const RENDER_CACHE_VERSION = 'audio-contract-v56-sampler-zone-gain';

export interface ProjectRenderRequest {
  project: AIMuseProject;
  destination: string;
  startTick?: number;
  endTick?: number;
  trackIds?: Id[];
  /** A stem taps its selected track before downstream buses and master. */
  stem?: boolean;
  /** Master export normalizes first, then applies the master fader. */
  skipMasterFader?: boolean;
  /** Measure the shared render without writing an output file or changing the project. */
  analysisOnly?: boolean;
  inlinePreview?: boolean;
  /** Internal playback monitor only; excluded from program exports and analysis. */
  playbackMetronome?: boolean;
}
export interface ProjectRenderResult { destination: string; durationSamples: number; warnings: string[]; analysis?: MixAnalysis; preview?: ReturnType<typeof encodePreview> }

function unsupported(subject: string, feature: string): never {
  throw new UnsupportedAudioRenderError(`${subject}: ${feature} is not supported by audio rendering. Bypass/remove this processing or render it externally and import WAV. See aimuse_help topic rendering.`);
}
const parameterRanges: Record<string, Record<string, readonly [number, number]>> = {
  soundfont: DEVICE_AUTOMATION_RANGES.soundfont,
  sampler: DEVICE_AUTOMATION_RANGES.sampler,
  'drum-rack': { ...DEVICE_AUTOMATION_RANGES['drum-rack'], choke: [0, 0] },
  'subtractive-synth': { ...DEVICE_AUTOMATION_RANGES['subtractive-synth'], ...SYNTH_SECOND_OSCILLATOR_RANGES },
  utility: DEVICE_AUTOMATION_RANGES.utility,
  eq: DEVICE_AUTOMATION_RANGES.eq,
  reverb: DEVICE_AUTOMATION_RANGES.reverb,
  chorus: DEVICE_AUTOMATION_RANGES.chorus,
  gate: DEVICE_AUTOMATION_RANGES.gate,
  saturator: DEVICE_AUTOMATION_RANGES.saturator,
  limiter: DEVICE_AUTOMATION_RANGES.limiter,
  compressor: DEVICE_AUTOMATION_RANGES.compressor,
  delay: DEVICE_AUTOMATION_RANGES.delay, analyzer: {},
};
function validateDevice(device: Device): void {
  if (device.bypassed) return;
  if (device.format !== 'builtin' || !RENDERED_BUILTINS.some((kind) => kind === device.builtinKind)) unsupported(device.name, device.builtinKind ?? device.format);
  if (device.latencySamples || device.stateAssetId || device.degraded) unsupported(device.name, 'latency compensation, opaque state or degraded device');
  if (device.builtinKind === 'soundfont' && !device.soundfont) unsupported(device.name, 'missing SoundFont settings');
  for (const [id, value] of Object.entries(device.parameters)) {
    const range = parameterRanges[device.builtinKind!]?.[id];
    if (!range || !Number.isFinite(value.value) || value.value < range[0] || value.value > range[1] || (['waveform', 'oscillator2Waveform'].includes(id) && !Number.isInteger(value.value))) unsupported(device.name, `parameter ${id}=${value.value}`);
  }
}
export async function renderProjectToWav({ project, destination, startTick = 0, endTick, trackIds, stem = false, skipMasterFader = false, analysisOnly = false, inlinePreview = false, playbackMetronome = false }: ProjectRenderRequest): Promise<ProjectRenderResult> {
  if (playbackMetronome && (analysisOnly || stem || skipMasterFader || trackIds)) throw new Error('Playback metronome cannot be combined with analysis, stems or export processing.');
  const effectiveEnd = endTick ?? Math.max(project.settings.ppq * 4, ...Object.values(project.clips).map((clip) => clip.startTick + clip.durationTicks), ...Object.values(project.sfxDeliverables).map((value) => value.endTick));
  if (!Number.isFinite(startTick) || !Number.isFinite(effectiveEnd) || startTick < 0 || effectiveEnd <= startTick) throw new Error('Audio render requires a positive tick range.');
  // Render preroll from the project origin so envelopes/delay have the same state in every range.
  const startSample = ticksToSamples(project, startTick); const endSample = ticksToSamples(project, effectiveEnd);
  if (!Number.isSafeInteger(endSample) || endSample > project.settings.sampleRate * 1800) throw new Error('Audio rendering currently supports up to 30 minutes from the project origin.');
  if (inlinePreview && (endSample > 6_000_000 || endSample - startSample > 192_000)) throw new Error('Inline preview exceeds the render budget. Use media_manage audition for longer ranges.');
  const frames = Math.max(1, endSample); const pcmBudget = new RenderPcmBudget(); const warnings = new Set<string>();
  const tracks = Object.values(project.tracks).filter((track) => track.kind !== 'folder'); const master = tracks.find((track) => track.kind === 'master');
  const levels: Record<Id, RenderedTrackLevels> = Object.fromEntries(tracks.map(track => [track.id, { peakL: 0, peakR: 0, rmsL: 0, rmsR: 0 }]));
  if (!master) throw new Error('Audio render requires a master track.');
  const routing = renderRouting(project, tracks, master);
  const selected = trackIds ? new Set(trackIds) : undefined;
  for (const id of selected ?? []) if (!project.tracks[id] || project.tracks[id].kind === 'folder') throw new Error(`Unknown or non-audio render track: ${id}.`);
  if (stem && trackIds?.length !== 1) throw new Error('A stem render requires exactly one track.');
  const anySolo = tracks.some((track) => track.solo);
  const eligible = (track: Track): boolean => { const path = [...routing.reachable.get(track.id)!]; return (!selected || path.some(id => selected.has(id))) && (!anySolo || path.some(id => project.tracks[id].solo)); };
  const rootTrack = stem ? project.tracks[trackIds![0]] : master;
  const isolatedDetectors = Boolean(selected || anySolo);
  const consumers = routing.consumerCounts(rootTrack.id, isolatedDetectors);
  type RenderedTrack = { data: Stereo; preFader?: Stereo; active: boolean; release(): void };
  const cache = new Map<string, RenderedTrack>();
  const releaseSource = (track: Track, full: boolean) => {
    const key = renderNodeKey(track.id, isolatedDetectors && full); const remaining = (consumers.get(key) ?? 1) - 1; consumers.set(key, remaining);
    if (remaining === 0) { const retired = cache.get(key); cache.delete(key); retired?.release(); }
  };
  const renderTrack = async (track: Track, fullSource = false): Promise<RenderedTrack> => {
    fullSource = isolatedDetectors && fullSource; const key = renderNodeKey(track.id, fullSource);
    const cached = cache.get(key); if (cached) return cached;
    const owned = allocateRenderStereo(pcmBudget, frames), data = owned.data;
    let preFaderOwned: OwnedRenderStereo | undefined;
    const remember = (active: boolean, preFader?: Stereo): RenderedTrack => { const result = { data, active, preFader, release: () => { owned.release(); preFaderOwned?.release(); } }; cache.set(key, result); return result; };
    if (track.mute) return remember(false);
    let active = false;
    for (const input of routing.inputs.get(track.id) ?? []) {
      const rendered = await renderTrack(input.source, fullSource); active ||= rendered.active;
      const source = input.preFader ? rendered.preFader ?? rendered.data : rendered.data; const gain = gainFromDb(input.gainDb);
      for (let i = 0; i < frames; i += 1) { data[0][i] += source[0][i] * gain; data[1][i] += source[1][i] * gain; }
      releaseSource(input.source, fullSource);
    }
    let clips = fullSource || eligible(track) ? track.clipIds.map((id) => project.clips[id]).filter((clip): clip is Clip => Boolean(clip && !clip.muted && clip.startTick < effectiveEnd)) : [];
    const inputActive = active;
    const ownsClips = fullSource || eligible(track);
    if (ownsClips && track.compPlaybackEnabled !== undefined && typeof track.compPlaybackEnabled !== 'boolean') unsupported(track.name, 'invalid comp playback mode');
    if (ownsClips && track.compPlaybackEnabled === true && track.kind !== 'audio') unsupported(track.name, 'audio-only comp playback');
    const comp = ownsClips && track.compPlaybackEnabled === true ? createAudioCompPlaybackPlan(project, track.id) : undefined;
    if (comp) clips = clips.filter(clip => comp.contributes(clip, endSample));
    active ||= clips.length > 0;
    if (!active) return remember(false);
    // Preserve the old contributing comp refusal before take filtering can silence its subject.
    if (track.compPlaybackEnabled !== true && Object.values(project.compSegments).some((segment) => segment.trackId === track.id)) unsupported(track.name, 'take-lane comping');
    if (comp) {
      // Each assigned clip is gated before summing; upstream input and track DSP stay ordinary.
    } else if ((track.kind === 'audio' || track.kind === 'instrument') && (fullSource || eligible(track))) {
      const activeLanes = Object.values(project.takeLanes).filter(lane => lane.trackId === track.id && lane.active);
      if (activeLanes.length > 1) throw new UnsupportedAudioRenderError(`${track.name}: multiple active take lanes. Select one lane or None in the Inspector, or use guarded take-lane.select, then retry.`);
      const selectedLaneId = activeLanes[0]?.id;
      clips = clips.filter(clip => clip.takeLaneId === undefined || clip.takeLaneId === selectedLaneId);
      active = inputActive || clips.length > 0;
      if (!active) return remember(false);
    } else if (clips.some(clip => clip.takeLaneId)) unsupported(track.name, 'take-lane comping');
    const devices = track.deviceIds.map((id) => project.devices[id]); for (const device of devices) { if (!device) throw new Error(`${track.name}: missing device.`); validateDevice(device); }
    const automation = renderAutomation(project, track);
    const activeDevices = devices.filter((device) => !device.bypassed); const synths = activeDevices.filter((device) => device.builtinKind === 'subtractive-synth' || device.builtinKind === 'soundfont' || device.builtinKind === 'sampler' || device.builtinKind === 'drum-rack');
    if (synths.length > 1 || (synths.length && activeDevices[0] !== synths[0])) unsupported(track.name, 'multiple or post-effect instruments');
    const soundfont = synths[0]?.builtinKind === 'soundfont' ? await loadSoundFont(project, synths[0].soundfont!) : undefined;
    const sample = synths[0]?.builtinKind === 'sampler' ? await loadSamplerBank(project, synths[0]) : undefined;
    const drums = synths[0]?.builtinKind === 'drum-rack' ? await loadDrumRack(project, synths[0]) : undefined;
    const drumChokes = drums ? createDrumChokePlan(project, clips.filter((clip): clip is MidiClip => clip.kind === 'midi'), drums.pads, effectiveEnd) : undefined;
    for (const clip of clips) {
      if (clip.loopEnabled && !clip.loopLengthTicks) throw new Error(`${clip.name}: enabled clip looping requires loopLengthTicks.`);
      if (clip.kind === 'midi') { if (!synths.length) warnings.add(`${track.name}: MIDI uses the sine guide voice; add Muse Synth for its envelope and filter controls.`); if (soundfont) await renderSoundFontClip(project, clip, data, synths[0], soundfont, clipEnvelope(project, clip), automation.devices.get(synths[0].id)); else if (drums) renderDrumRackClip(project, clip, data, synths[0], drums, clipEnvelope(project, clip), warnings, automation.devices.get(synths[0].id), drumChokes?.(clip.id)); else if (sample) renderSamplerBankClip(project, clip, data, synths[0], sample, clipEnvelope(project, clip), automation.devices.get(synths[0].id)); else renderMidi(project, clip, data, synths[0], synths[0] ? automation.devices.get(synths[0].id) : undefined); }
      else { if (synths.length) unsupported(track.name, 'audio clips through a synth instrument'); await renderAudio(project, clip, data, warnings, comp?.gateForClip(clip)); }
    }
    for (const device of activeDevices) {
      const source = routing.sidechainSources.get(device.id); const key = source ? (await renderTrack(source, true)).data : undefined;
      processDevice(data, device, project.settings.sampleRate, automation.devices.get(device.id), key);
      if (source) releaseSource(source, true);
    }
    if (routing.preFaderSources.has(track.id)) preFaderOwned = copyRenderStereo(pcmBudget, data);
    const preFader = preFaderOwned?.data;
    if (!(track.id === master.id && skipMasterFader)) applyTrackFader(data, track, project, 0, automation.track);
    if (analysisOnly && !fullSource) levels[track.id] = renderedLevels(data, startSample, endSample);
    return remember(active, preFader);
  };
  const rendered = await renderTrack(rootTrack);
  // The root backing storage is private and no routing consumer runs after this point.
  let data = rendered.data.map((channel) => channel.subarray(startSample, Math.max(startSample + 1, endSample)));
  if (playbackMetronome) mixPlaybackMetronome(project, data, startSample, effectiveEnd);
  if (project.settings.channelLayout === 'mono' && !skipMasterFader) {
    const left = data[0], right = data[1];
    for (let index = 0; index < left.length; index++) left[index] = (left[index] + right[index]) * 0.5;
    data = [left];
  }
  if (data.some((channel) => channel.some((sample) => !Number.isFinite(sample)))) throw new Error('Audio rendering produced non-finite samples.');
  if (inlinePreview) return { destination, durationSamples: data[0].length, warnings: [...warnings], preview: encodePreview(data, project.settings.sampleRate) };
  let analysis: MixAnalysis | undefined;
  if (analysisOnly) {
    const measurement = measureLoudness({ data, frames: data[0].length, channels: data.length, sampleRate: project.settings.sampleRate });
    levels[master.id] = renderedLevels(data);
    analysis = { projectId: project.id, revision: project.revision, startTick, endTick: effectiveEnd, sampleRate: project.settings.sampleRate, durationSamples: data[0].length, tracks: levels, master: { integratedLufs: measurement.integratedLufs, samplePeak: measurement.samplePeak, shortBlockPadded: measurement.shortBlockPadded, truePeak: estimateTruePeak({ data, frames: data[0].length, channels: data.length, sampleRate: project.settings.sampleRate }), waveformPeaks: waveformPeaks(data) }, warnings: [...warnings] };
  } else await atomicWriteFile(destination, encodeFloat32Wav(data, project.settings.sampleRate, false));
  return { destination, durationSamples: data[0].length, warnings: [...warnings], ...(analysis ? { analysis } : {}) };
}

function fadeValue(fade: Fade, amount: number): number { const x = Math.max(0, Math.min(1, amount)); return fade.curve === 'equal-power' ? Math.sin(x * Math.PI / 2) : fade.curve === 's-curve' ? x * x * (3 - 2 * x) : x; }
function clipEnvelope(project: AIMuseProject, clip: Clip): (frame: number) => number {
  const start = ticksToSamples(project, clip.startTick); const end = ticksToSamples(project, clip.startTick + clip.durationTicks);
  const attack = ticksToSamples(project, clip.startTick + clip.fadeIn.durationTicks) - start;
  const release = end - ticksToSamples(project, clip.startTick + Math.max(0, clip.durationTicks - clip.fadeOut.durationTicks));
  return (frame) => (attack ? fadeValue(clip.fadeIn, (frame - start) / attack) : 1) * (release ? fadeValue(clip.fadeOut, (end - 1 - frame) / release) : 1);
}
function* repetitions(clip: Clip, endTick: number): Generator<number> { const step = clip.loopEnabled ? clip.loopLengthTicks! : clip.durationTicks; for (let offset = 0; offset < Math.min(clip.durationTicks, endTick - clip.startTick); offset += step) yield offset; }
function renderMidi(project: AIMuseProject, clip: MidiClip, data: Stereo, synth?: Device, automation?: DeviceAutomationContext): void {
  const fs = project.settings.sampleRate; const clipEnd = ticksToSamples(project, clip.startTick + clip.durationTicks); const fade = clipEnvelope(project, clip); const gain = gainFromDb(clip.gainDb) * 0.12;
  const waveform = (synth ? parameter(synth, 'waveform', 0) : 0) as SynthWaveform;
  const secondMix = synth ? parameter(synth, 'oscillator2Mix', 0) : 0;
  const secondWaveform = (synth ? parameter(synth, 'oscillator2Waveform', 0) : 0) as SynthWaveform;
  const secondDetune = synth ? parameter(synth, 'oscillator2Detune', 0) : 0;
  const secondRatio = 2 ** (secondDetune / 12);
  const secondAutomation = Boolean(automation && (automation.readers.oscillator2Mix || automation.readers.oscillator2Detune || automation.readers.oscillator2Waveform));
  const controls = orderedMidiControls(clip); const bends = orderedMidiBends(clip);
  if (controls.some((event) => ![7, 11, 64].includes(event.controller))) unsupported(clip.name, 'MIDI controllers other than CC7/CC11/CC64');
  const noteOff = sustainNoteOff(clip);
  for (const note of Object.values(clip.notes)) if (note.probability > 0 && note.probability < 1) unsupported(clip.name, 'fractional note probability');
  for (const offset of repetitions(clip, samplesToTicks(project, data[0].length))) for (const note of Object.values(clip.notes)) {
    if (!note.probability || !note.velocity || (clip.loopEnabled && note.startTick >= clip.loopLengthTicks!)) continue;
    const baseTick = clip.startTick + offset; const noteStart = ticksToSamples(project, baseTick + note.startTick);
    const cycleEndTick = baseTick + (clip.loopEnabled ? clip.loopLengthTicks! : clip.durationTicks);
    const noteEnd = ticksToSamples(project, baseTick + noteOff(note, Math.min(cycleEndTick, clip.startTick + clip.durationTicks) - baseTick));
    const attack = Math.max(1, fs * (synth ? parameter(synth, 'attack', 0.01) : 0.008)); const release = Math.max(1, fs * (synth ? parameter(synth, 'release', 0.4) : 0.06));
    const envelopeValues = synth ? { attack: parameter(synth, 'attack', 0.01), decay: parameter(synth, 'decay', 0), sustain: parameter(synth, 'sustain', 1), release: parameter(synth, 'release', 0.4) } : undefined;
    const staticEnvelopeValues = envelopeValues && { ...envelopeValues };
    const envelopeParameters = ['attack', 'decay', 'sustain', 'release'] as const;
    const automatedEnvelope = envelopeValues && automation && envelopeParameters.some(id => automation.readers[id]) ? createAutomatedSynthEnvelope(fs, noteEnd - noteStart, envelopeValues) : undefined;
    const synthEnvelope = envelopeValues && !automatedEnvelope ? createSynthEnvelope(fs, envelopeValues, noteEnd - noteStart) : undefined;
    const end = Math.min(data[0].length, clipEnd, ticksToSamples(project, cycleEndTick), noteEnd + (synth ? Math.ceil(automation?.readers.release ? fs * 10 : release) : 0));
    const filter = synth ? automation && (automation.readers.cutoff || automation.readers.resonance)
      ? createAutomatedSynthFilter(fs, parameter(synth, 'cutoff', 8000), parameter(synth, 'resonance', 0.15), automation)
      : lowPass(fs, parameter(synth, 'cutoff', 8000), 0.5 + parameter(synth, 'resonance', 0.15) * 9.5) : (sample: number) => sample;
    const events = [...controls.filter((event) => event.channel === note.channel && event.controller !== 64).map((event) => ({ frame: ticksToSamples(project, baseTick + event.tick), kind: event.controller, value: event.value })), ...bends.filter((event) => event.channel === note.channel).map((event) => ({ frame: ticksToSamples(project, baseTick + event.tick), kind: -1, value: event.value }))].sort((a, b) => a.frame - b.frame);
    let eventIndex = 0; let volume = 1; let expression = 1; let bend = 0; let phase = 0; let secondPhase = 0;
    for (let frame = noteStart; frame < end; frame += 1) {
      while (eventIndex < events.length && events[eventIndex].frame <= frame) { const event = events[eventIndex++]; if (event.kind === 7) volume = event.value; else if (event.kind === 11) expression = event.value; else bend = event.value; }
      const held = Math.min(1, (frame - noteStart) / attack);
      if (automatedEnvelope) { const tick = automation!.tickAt(frame); for (const id of envelopeParameters) envelopeValues![id] = automation!.readers[id]?.(frame, tick) ?? staticEnvelopeValues![id]; }
      const envelope = automatedEnvelope ? automatedEnvelope.at(frame - noteStart, envelopeValues!) : synthEnvelope ? synthEnvelope(frame - noteStart) : Math.min(held, (noteEnd - frame) / release);
      if (automatedEnvelope?.finished) break;
      const phaseStep = 2 * Math.PI * 440 * 2 ** ((note.pitch - 69 + bend * 2) / 12) / fs;
      let voice = oscillatorSample(phase, phaseStep / (2 * Math.PI), (automation?.readers.waveform?.(frame, automation.tickAt(frame)) ?? waveform) as SynthWaveform);
      const secondTick = secondAutomation ? automation!.tickAt(frame) : 0;
      const mix = secondAutomation ? automation!.readers.oscillator2Mix?.(frame, secondTick) ?? secondMix : secondMix;
      const secondStep = phaseStep * (secondAutomation && automation!.readers.oscillator2Detune ? 2 ** ((automation!.readers.oscillator2Detune(frame, secondTick) ?? secondDetune) / 12) : secondRatio);
      if (mix > 0) {
        if (secondStep >= Math.PI) unsupported(synth!.name, 'oscillator 2 at or above Nyquist; lower its tuning/note pitch or increase the sample rate');
        const shape = (secondAutomation ? automation!.readers.oscillator2Waveform?.(frame, secondTick) ?? secondWaveform : secondWaveform) as SynthWaveform;
        voice = voice * (1 - mix) + oscillatorSample(secondPhase, secondStep / (2 * Math.PI), shape) * mix;
      }
      // Automated controls retain the accumulated phase even during a zero-mix interval.
      if (mix > 0 || secondAutomation) secondPhase = (secondPhase + secondStep) % (2 * Math.PI);
      const sample = filter(voice * envelope, frame) * note.velocity * volume * expression * gain * fade(frame);
      phase = (phase + phaseStep) % (2 * Math.PI);
      data[0][frame] += sample; data[1][frame] += sample;
    }
  }
}
async function renderAudio(project: AIMuseProject, clip: AudioClip, data: Stereo, warnings: Set<string>, contributionGate?: AudioContributionGate): Promise<void> {
  if (clip.warpMarkers.length || (clip.stretchMode === 'stretch' && clip.transposeSemitones !== 0)) unsupported(clip.name, 'time stretching or warp markers');
  const asset = project.assets[clip.assetId]; if (!asset) throw new Error(`${clip.name}: source asset is missing.`);
  const decoded = await readRenderWav(project, asset);
  renderAudioClipPcm(project, clip, decoded, data, warnings, 0, contributionGate);
}

/** Shared clip DSP into a buffer beginning at an absolute project sample frame. */
export function renderAudioClipPcm(project: AIMuseProject, clip: AudioClip, decoded: import('./wav').DecodedWav, data: Stereo, warnings: Set<string>, frameOrigin = 0, contributionGate?: AudioContributionGate): void {
  if (clip.warpMarkers.length || (clip.stretchMode === 'stretch' && clip.transposeSemitones !== 0)) unsupported(clip.name, 'time stretching or warp markers');
  const asset = project.assets[clip.assetId]; if (!asset) throw new Error(`${clip.name}: source asset is missing.`);
  if (clip.sourceStartSample + clip.sourceDurationSamples > decoded.frames) throw new Error(`${clip.name}: source range exceeds the WAV's ${decoded.frames} frames.`);
  if (decoded.data.some((channel) => channel.some((sample) => !Number.isFinite(sample)))) throw new Error(`${asset.name}: WAV contains non-finite samples.`);
  if (decoded.sampleRate !== project.settings.sampleRate) warnings.add(`${asset.name}: resampled ${decoded.sampleRate} Hz to ${project.settings.sampleRate} Hz with windowed-sinc interpolation.`);
  const naturalFrames = clip.sourceDurationSamples * project.settings.sampleRate / decoded.sampleRate;
  const timelineFrames = ticksToSamples(project, clip.startTick + (clip.loopEnabled ? clip.loopLengthTicks! : clip.durationTicks)) - ticksToSamples(project, clip.startTick);
  const tickTolerance = ticksToSamples(project, clip.startTick + 1) - ticksToSamples(project, clip.startTick) + 1;
  if (clip.stretchMode === 'stretch' && timelineFrames > naturalFrames + tickTolerance) unsupported(clip.name, 'time stretching beyond the natural source duration');
  const step = decoded.sampleRate / project.settings.sampleRate * 2 ** (clip.transposeSemitones / 12); const interpolate = sampleInterpolator(step);
  const fade = clipEnvelope(project, clip); const gain = clip.muted ? 0 : gainFromDb(clip.gainDb); const sourceEnd = clip.sourceStartSample + clip.sourceDurationSamples;
  const bufferEnd = frameOrigin + data[0].length; const clipEnd = Math.min(bufferEnd, ticksToSamples(project, clip.startTick + clip.durationTicks));
  for (const offset of repetitions(clip, samplesToTicks(project, bufferEnd))) {
    const start = ticksToSamples(project, clip.startTick + offset); const end = Math.min(clipEnd, ticksToSamples(project, clip.startTick + offset + (clip.loopEnabled ? clip.loopLengthTicks! : clip.durationTicks)));
    for (let frame = Math.max(start, frameOrigin); frame < end; frame += 1) { const age = (frame - start) * step; if (age >= clip.sourceDurationSamples) break; if (contributionGate && !contributionGate(frame)) continue; const position = clip.reverse ? sourceEnd - 1 - age : clip.sourceStartSample + age; const level = gain * fade(frame); for (let channel = 0; channel < 2; channel += 1) data[channel][frame - frameOrigin] += interpolate(decoded.data[Math.min(channel, decoded.channels - 1)], position, clip.sourceStartSample, sourceEnd) * level; }
  }
}
