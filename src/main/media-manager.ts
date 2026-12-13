import { MAX_SOUNDFONT_BYTES, parseSoundFont, soundFontPresets } from './soundfont-bank';
import { DEFAULT_SOUNDFONT } from '../common/soundfont-library';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { constants, createReadStream } from 'node:fs';
import { copyFile, mkdir, rename, rm, stat } from 'node:fs/promises';
import { basename, extname, join, resolve } from 'node:path';
import { parseFile } from 'music-metadata';
import { decodeMidiImport, MAX_MIDI_IMPORT_BYTES } from './midi-import';
import {
  HUMAN_ACTOR, createId, createTrack, endTickAfterSeconds, entityBase, nowIso,
  type AIMuseProject, type Actor, type AudioClip, type Id, type MediaAsset, type MidiClip, type ProjectOperation, type ProjectTransaction,
} from '@aimuse/core';
import { AuthorityManager } from './authority-manager';
import { atomicWriteFile, sha256File } from './persistence';
import { ProjectService } from './project-service';
import { decodeWav, type DecodedWav } from './wav';
import { inspectVerifiedWavStream, inspectWav } from './wav-inspection';
import { readBoundedWavBytes } from './read-wav-bytes';
import { assertVerifiedWavPcmCapacity, MAX_VERIFIED_WAV_FILE_BYTES, wavFileCapacityMessage } from './wav-source-capacity';
import { estimateTruePeak } from './true-peak';
import type { TruePeakEstimate } from '../common/mix-analysis';
import { readBoundedFileBytes } from './read-bounded-file-bytes';
import type { AudioWaveform, ProcessedAudioWaveform, ProcessedAudioWaveformRequest } from '../common/audio-waveform';
import { parseProcessedWaveformRequest, processedClipPeaks } from './processed-audio-waveform';
import type { AudioTrimRequest, AudioTrimResult } from '../common/audio-source-trim';
import { findQuietEdges, parseAudioTrimRequest } from './audio-source-trim';
import { assertLoudnessSourceFormat, measureLoudness, type LoudnessMeasurement } from './loudness';

const SUPPORTED = new Map<string, string>([
  ['.wav', 'audio/wav'], ['.flac', 'audio/flac'], ['.mp3', 'audio/mpeg'], ['.aac', 'audio/aac'], ['.m4a', 'audio/mp4'],
  ['.sf2', 'audio/sf2'], ['.ogg', 'audio/ogg'], ['.mid', 'audio/midi'], ['.midi', 'audio/midi'],
]);

export interface AudioAnalysis {
  version: 1; assetId: Id; sampleRate: number; channels: number; durationSamples: number;
  peakDbfs: number; rmsDbfs: number; integratedLufs: number; loudness: LoudnessMeasurement; estimatedTempo?: number; estimatedKey?: string;
  truePeak?: TruePeakEstimate;
  transientSamples: number[]; waveform: Array<{ min: number; max: number; rms: number }>;
}

export interface ImportedMedia { asset: MediaAsset; managedPath: string; warnings: string[] }

export interface MediaImportFileEffect {
  index: number;
  outcome: 'pending' | 'running' | 'imported' | 'warning';
  sourceRead: 'not-started' | 'may-be-partial' | 'completed';
  cache: 'unchanged' | 'may-be-partial' | 'retained';
  projectTransaction: 'unchanged' | 'may-have-committed' | 'committed';
  assetSource: 'unchanged' | 'registered';
  assetId?: Id;
  warning?: string;
}

export type MediaImportObserver = (effect: MediaImportFileEffect) => void;

export interface MediaImportRuntime {
  makeCacheDirectory(path: string): Promise<void>;
  statSource(path: string): Promise<{ isFile(): boolean; size: number }>;
  hashSource(path: string): Promise<{ sha256: string; byteLength: number }>;
  copyToCache(source: string, destination: string): Promise<void>;
  readSource(path: string, maxBytes: number, expectedByteLength: number, kind: 'MIDI' | 'SoundFont'): Promise<Buffer>;
  streamSource(path: string): AsyncIterable<Buffer>;
}

export interface MediaManagerOptions { importRuntime?: Partial<MediaImportRuntime> }

function db(value: number): number { return value > 0 ? 20 * Math.log10(value) : -120; }
function xml(value: string): string { return value.replace(/[&<>"']/g, (match) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[match]!); }

export function analyzePcm(decoded: DecodedWav, assetId: Id): AudioAnalysis {
  const loudness = measureLoudness(decoded);
  const frames = decoded.frames; let energy = 0;
  for (const channel of decoded.data) for (const sample of channel) energy += sample * sample;
  const rms = Math.sqrt(energy / Math.max(1, decoded.frames * decoded.channels));
  const waveform: AudioAnalysis['waveform'] = [];
  const binCount = Math.min(1024, Math.max(64, Math.ceil(frames / 2048))); const binSize = Math.max(1, Math.ceil(frames / binCount));
  const envelope = new Float32Array(Math.ceil(frames / 512));
  for (let bin = 0; bin < binCount; bin++) {
    let minimum = Infinity; let maximum = -Infinity; let sum = 0;
    const start = bin * binSize; const end = Math.min(frames, start + binSize);
    for (const channel of decoded.data) for (let index = start; index < end; index++) {
      const value = channel[index]; minimum = Math.min(minimum, value); maximum = Math.max(maximum, value); sum += value * value;
    }
    waveform.push({ min: end > start ? minimum : 0, max: end > start ? maximum : 0, rms: Math.sqrt(sum / Math.max(1, (end - start) * decoded.channels)) });
  }
  for (let bin = 0; bin < envelope.length; bin++) {
    let sum = 0; const start = bin * 512; const end = Math.min(frames, start + 512);
    for (const channel of decoded.data) for (let index = start; index < end; index++) sum += channel[index] * channel[index];
    envelope[bin] = Math.sqrt(sum / Math.max(1, (end - start) * decoded.channels));
  }
  const transients: number[] = []; let previous = 0; let meanFlux = 0; const flux = new Float32Array(envelope.length);
  for (let index = 0; index < envelope.length; index += 1) { flux[index] = Math.max(0, envelope[index] - previous); previous = envelope[index]; meanFlux += flux[index]; }
  meanFlux /= Math.max(1, flux.length); for (let index = 2; index < flux.length - 2; index += 1) if (flux[index] > meanFlux * 3 && flux[index] >= flux[index - 1] && flux[index] >= flux[index + 1]) transients.push(index * 512);
  const envelopeRate = decoded.sampleRate / 512; let bestBpm: number | undefined; let bestScore = 0;
  if (frames >= decoded.sampleRate * 4) for (let bpm = 60; bpm <= 200; bpm += 1) { const lag = Math.round(envelopeRate * 60 / bpm); let score = 0; for (let index = lag; index < flux.length; index += 1) score += flux[index] * flux[index - lag]; if (score > bestScore) { bestScore = score; bestBpm = bpm; } }
  const pitchEnergy = new Array<number>(12).fill(0); const analysisFrames = Math.min(frames, decoded.sampleRate * 30); const stride = Math.max(1, Math.floor(analysisFrames / 12_000));
  for (let midi = 36; midi <= 83; midi++) {
    const frequency = 440 * 2 ** ((midi - 69) / 12); const omega = 2 * Math.PI * frequency / decoded.sampleRate;
    for (const channel of decoded.data) {
      let real = 0; let imaginary = 0;
      for (let index = 0; index < analysisFrames; index += stride) { real += channel[index] * Math.cos(omega * index); imaginary -= channel[index] * Math.sin(omega * index); }
      pitchEnergy[midi % 12] += Math.hypot(real, imaginary) / decoded.channels;
    }
  }
  const major = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88]; const minor = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17]; const names = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B']; let key: string | undefined; let keyScore = 0;
  for (let root = 0; root < 12; root += 1) for (const [profile, suffix] of [[major, 'major'], [minor, 'minor']] as const) { let score = 0; for (let note = 0; note < 12; note += 1) score += pitchEnergy[(note + root) % 12] * profile[note]; if (score > keyScore) { keyScore = score; key = `${names[root]} ${suffix}`; } }
  // Keep the legacy numeric floor for clients; loudness.integratedLufs=null
  // explicitly distinguishes silence/below-gate material from a measured value.
  const integratedLufs = loudness.integratedLufs ?? -120;
  return { version: 1, assetId, sampleRate: decoded.sampleRate, channels: decoded.channels, durationSamples: decoded.frames, peakDbfs: db(loudness.samplePeak), rmsDbfs: db(rms), integratedLufs, loudness, truePeak: estimateTruePeak(decoded), estimatedTempo: bestBpm, estimatedKey: key, transientSamples: transients.slice(0, 10_000), waveform };
}

function waveformSvg(name: string, waveform: AudioAnalysis['waveform']): string {
  const width = 1200; const height = 240; const step = width / Math.max(1, waveform.length); const upper = waveform.map((bin, index) => `${index ? 'L' : 'M'} ${(index * step).toFixed(2)} ${(height / 2 - bin.max * height * 0.44).toFixed(2)}`).join(' '); const lower = waveform.slice().reverse().map((bin, reverseIndex) => { const index = waveform.length - reverseIndex - 1; return `L ${(index * step).toFixed(2)} ${(height / 2 - bin.min * height * 0.44).toFixed(2)}`; }).join(' ');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><title>${xml(name)}</title><rect width="100%" height="100%" rx="18" fill="#11131a"/><path d="${upper} ${lower} Z" fill="#8b5cf6" opacity=".82"/><path d="M0 ${height / 2}H${width}" stroke="#fff" opacity=".12"/></svg>`;
}

function spectrogramSvg(name: string, decoded: DecodedWav): string {
  const columns = 96; const rows = 48; const values = new Float32Array(columns * rows); let maximum = 1e-9; const window = 512;
  for (let column = 0; column < columns; column++) {
    const start = Math.floor(column / Math.max(1, columns - 1) * Math.max(0, decoded.frames - window));
    for (let row = 0; row < rows; row++) {
      const bin = 1 + Math.floor((row / rows) ** 2 * 127); let power = 0;
      for (const channel of decoded.data) {
        let real = 0; let imaginary = 0;
        for (let index = 0; index < window && start + index < decoded.frames; index++) {
          const value = channel[start + index] * (0.5 - 0.5 * Math.cos(2 * Math.PI * index / (window - 1)));
          const phase = 2 * Math.PI * bin * index / window; real += value * Math.cos(phase); imaginary -= value * Math.sin(phase);
        }
        power += real * real + imaginary * imaginary;
      }
      const magnitude = Math.log1p(Math.sqrt(power / decoded.channels)); values[column * rows + row] = magnitude; maximum = Math.max(maximum, magnitude);
    }
  }
  const cells: string[] = []; for (let column = 0; column < columns; column += 1) for (let row = 0; row < rows; row += 1) { const value = values[column * rows + row] / maximum; cells.push(`<rect x="${column}" y="${rows - row - 1}" width="1.05" height="1.05" fill="hsl(${270 - value * 110} 85% ${8 + value * 62}%)"/>`); }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="480" viewBox="0 0 ${columns} ${rows}" preserveAspectRatio="none"><title>${xml(name)}</title><rect width="100%" height="100%" fill="#090a0f"/>${cells.join('')}</svg>`;
}

function rootTrackInsertionIndex(project: AIMuseProject): number {
  const masterIndex = project.trackOrder.findIndex(id => project.tracks[id]?.kind === 'master');
  return masterIndex < 0 ? project.trackOrder.length : masterIndex;
}

function midiImportOperations(project: AIMuseProject, midi: ReturnType<typeof decodeMidiImport>, filename: string, actor: Actor): ProjectOperation[] {
  const scale = project.settings.ppq / midi.ppq;
  const master = Object.values(project.tracks).find((track) => track.kind === 'master');
  const insertionIndex = rootTrackInsertionIndex(project);
  const operations: ProjectOperation[] = [];
  const sourceTracks = midi.tracks.filter((track) => track.notes.length || track.pitchBends.length || track.orderedControls.length);
  if (sourceTracks.length > 170) throw new Error('MIDI file has too many populated tracks for one validated import transaction.');
  sourceTracks.forEach((source, index) => {
    const track = createTrack('instrument', source.name.trim() || `${basename(filename, extname(filename))} ${index + 1}`, '#8b5cf6', actor);
    track.routing.outputTrackId = master?.id;
    const notes = Object.fromEntries(source.notes.map((sourceNote) => {
      const note = { ...entityBase('note', actor), startTick: Math.max(0, Math.round(sourceNote.ticks * scale)), durationTicks: Math.max(1, Math.round(sourceNote.durationTicks * scale)), pitch: sourceNote.midi, velocity: sourceNote.velocity, releaseVelocity: sourceNote.noteOffVelocity, channel: source.channel, probability: 1 };
      return [note.id, note];
    }));
    const controls = Object.fromEntries(source.orderedControls.map((sourceEvent) => {
      const event = { ...entityBase('cc', actor), tick: Math.max(0, Math.round(sourceEvent.ticks * scale)), controller: sourceEvent.number, value: sourceEvent.value, channel: source.channel };
      return [event.id, event];
    }));
    const pitchBends = Object.fromEntries(source.pitchBends.map((sourceEvent) => {
      const event = { ...entityBase('bend', actor), tick: Math.max(0, Math.round(sourceEvent.ticks * scale)), value: Math.max(-1, Math.min(1, sourceEvent.value)), channel: source.channel };
      return [event.id, event];
    }));
    // Admitted files can contain more events than a JavaScript call accepts as
    // arguments. Fold the extent without spreading event arrays into Math.max.
    let endTick = project.settings.ppq * 4;
    for (const note of Object.values(notes)) endTick = Math.max(endTick, note.startTick + note.durationTicks);
    for (const event of Object.values(controls)) endTick = Math.max(endTick, event.tick + 1);
    for (const event of Object.values(pitchBends)) endTick = Math.max(endTick, event.tick + 1);
    const clip: MidiClip = {
      ...entityBase('clip', actor), kind: 'midi', trackId: track.id, name: source.name.trim() || basename(filename, extname(filename)), color: track.color,
      startTick: 0, durationTicks: endTick, muted: false, gainDb: 0, fadeIn: { durationTicks: 0, curve: 'equal-power' }, fadeOut: { durationTicks: 0, curve: 'equal-power' }, loopEnabled: false,
      notes, noteOrder: Object.keys(notes), controls, controlOrder: Object.keys(controls), pitchBends, pitchBendOrder: Object.keys(pitchBends),
    };
    operations.push({ kind: 'track.add', track, index: insertionIndex + index }, { kind: 'device.add', device: { ...entityBase('device', actor), trackId: track.id, format: 'builtin', builtinKind: 'soundfont', name: 'SoundFont', bypassed: false, degraded: false, latencySamples: 0, parameters: {}, soundfont: { ...DEFAULT_SOUNDFONT, bank: source.instrument.percussion ? 128 : 0, program: source.instrument.number } } }, { kind: 'clip.add', clip });
  });
  return operations;
}

export class MediaManager {
  private readonly importRuntime: MediaImportRuntime;
  private sourceReadQueue: Promise<unknown> = Promise.resolve();
  private pendingSourceReads = 0;
  private readonly waveformRequests = new Map<string, Promise<AudioWaveform>>();
  private readonly trimRequests = new Map<string, Promise<AudioTrimResult>>();
  private readonly processedWaveformRequests = new Map<string, Promise<ProcessedAudioWaveform>>();

  constructor(private readonly root: string, private readonly projects: ProjectService, private readonly authority: AuthorityManager, options: MediaManagerOptions = {}) {
    this.importRuntime = {
      makeCacheDirectory: async (path) => { await mkdir(path, { recursive: true }); },
      statSource: (path) => stat(path),
      hashSource: (path) => sha256File(path),
      copyToCache: (source, destination) => copyFile(source, destination, constants.COPYFILE_EXCL),
      readSource: readBoundedFileBytes,
      streamSource: (path) => createReadStream(path),
      ...options.importRuntime,
    };
  }

  async importPaths(projectId: Id, paths: string[], actor: Actor = HUMAN_ACTOR, authorityOverride = false, observer?: MediaImportObserver): Promise<{ imported: ImportedMedia[]; warnings: string[] }> {
    if (paths.length > 512) throw new Error('A media import is limited to 512 files.'); const project = this.projects.getProject(projectId); if (!project) throw new Error('Project is not open.');
    const imported: ImportedMedia[] = []; const warnings: string[] = []; await this.importRuntime.makeCacheDirectory(join(this.root, 'media'));
    for (const [index, requestedPath] of paths.entries()) {
      const effect: MediaImportFileEffect = { index, outcome: 'pending', sourceRead: 'not-started', cache: 'unchanged', projectTransaction: 'unchanged', assetSource: 'unchanged' };
      const report = () => { try { observer?.(structuredClone(effect)); } catch { /* Progress reporting must not change import semantics. */ } };
      effect.outcome = 'running'; report();
      try {
      const sourcePath = resolve(requestedPath); const extension = extname(sourcePath).toLowerCase(); const mimeType = SUPPORTED.get(extension); if (!mimeType) throw new Error(`Unsupported media type: ${extension || '(none)'}`);
      if (actor.kind === 'agent' && !authorityOverride) { const decision = await this.authority.file(sourcePath, 'read', true); if (!decision.allowed) throw new Error(decision.reason); }
      const info = await this.importRuntime.statSource(sourcePath); if (!info.isFile() || info.size <= 0 || info.size > 16 * 1024 ** 3) throw new Error('Media file size is outside AIMuse limits.');
      if (extension === '.sf2' && info.size > MAX_SOUNDFONT_BYTES) throw new Error('SoundFont exceeds the 256 MiB limit.');
      const isMidi = mimeType === 'audio/midi';
      if (isMidi && info.size > MAX_MIDI_IMPORT_BYTES) throw new Error('MIDI import exceeds the 16 MiB file limit.');
      effect.sourceRead = 'may-be-partial'; report(); const hashed = await this.importRuntime.hashSource(sourcePath); effect.sourceRead = 'completed'; report();
      if (hashed.byteLength <= 0 || hashed.byteLength > 16 * 1024 ** 3) throw new Error('Media file size is outside AIMuse limits.');
      if (extension === '.sf2' && hashed.byteLength > MAX_SOUNDFONT_BYTES) throw new Error('SoundFont exceeds the 256 MiB limit.');
      if (isMidi && hashed.byteLength > MAX_MIDI_IMPORT_BYTES) throw new Error('MIDI import exceeds the 16 MiB file limit.');
      const managedPath = join(this.root, 'media', hashed.sha256); const stagingPath = `${managedPath}.${createId('import')}.tmp`;
      let promotionStarted = false; effect.cache = 'may-be-partial'; report();
      try {
        await this.importRuntime.copyToCache(sourcePath, stagingPath);
        const copied = await this.importRuntime.hashSource(stagingPath);
        if (copied.sha256 !== hashed.sha256 || copied.byteLength !== hashed.byteLength) throw new Error('Media changed while importing; import it again.');
        promotionStarted = true; await rename(stagingPath, managedPath); effect.cache = 'retained'; report();
      } catch (error) {
        try { await rm(stagingPath, { force: true }); if (!promotionStarted) effect.cache = 'unchanged'; } catch { /* Partial staging data remains possible; preserve the conservative effect. */ }
        throw error;
      }
      const binaryBytes = extension === '.sf2' || isMidi ? await this.importRuntime.readSource(managedPath, isMidi ? MAX_MIDI_IMPORT_BYTES : MAX_SOUNDFONT_BYTES, hashed.byteLength, isMidi ? 'MIDI' : 'SoundFont') : undefined;
      if (binaryBytes && (binaryBytes.length !== hashed.byteLength || createHash('sha256').update(binaryBytes).digest('hex') !== hashed.sha256)) throw new Error('Media cache changed while importing; import it again.');
      const soundfontBytes = extension === '.sf2' ? binaryBytes : undefined;
      const presets = soundfontBytes ? soundFontPresets(parseSoundFont(soundfontBytes)) : undefined;
      const wav = mimeType === 'audio/wav' ? await inspectVerifiedWavStream(this.importRuntime.streamSource(managedPath), hashed) : undefined;
      const metadata = presets || isMidi || wav ? undefined : await parseFile(managedPath, { duration: true, skipCovers: true }).catch(() => undefined); const timestamp = nowIso(); const base = { id: createId('asset'), revision: 0, createdAt: timestamp, updatedAt: timestamp, createdBy: actor.id, updatedBy: actor.id };
      const asset: MediaAsset = { ...base, kind: presets ? 'soundfont' : mimeType === 'audio/midi' ? 'midi' : 'audio', ...(presets ? { soundfontPresets: presets } : {}), ...(wav?.sampleLoop ? { sampleLoop: wav.sampleLoop } : {}), ...(wav?.sampleCues ? { sampleCues: wav.sampleCues } : {}), name: basename(sourcePath), mimeType, sha256: hashed.sha256, byteLength: hashed.byteLength, storage: 'managed-cache', externalPath: managedPath, sampleRate: wav?.sampleRate ?? metadata?.format.sampleRate, channels: wav?.channels ?? metadata?.format.numberOfChannels, durationSamples: wav?.frames ?? (metadata?.format.duration && metadata.format.sampleRate ? Math.round(metadata.format.duration * metadata.format.sampleRate) : undefined), source: 'import' };
      const operations: ProjectOperation[] = [{ kind: 'asset.add', asset }];
      const midi = asset.kind === 'midi' ? decodeMidiImport(binaryBytes!) : undefined;
      effect.assetId = asset.id; effect.projectTransaction = 'may-have-committed'; report();
      const tx: ProjectTransaction = { id: createId('tx'), clientOperationId: createId('import'), projectId, actor, label: `Import ${asset.name}`, createdAt: timestamp, operations, checkpointPolicy: 'none' };
      const result = midi ? await this.projects.applyDerived(projectId, current => ({ ...tx, operations: [...operations, ...midiImportOperations(current, midi, asset.name, actor)] }), actor) : await this.projects.apply(tx, actor); if (result.status !== 'committed') { if (result.status !== 'engine-error') effect.projectTransaction = 'unchanged'; throw new Error(result.message ?? 'Import transaction failed.'); }
      effect.projectTransaction = 'committed'; report(); this.projects.registerAssetSource(asset.id, managedPath); effect.assetSource = 'registered'; effect.outcome = 'imported'; report(); const metadataWarnings = (wav?.warnings ?? []).map(warning => `${asset.name}: ${warning}`); warnings.push(...metadataWarnings); imported.push({ asset, managedPath, warnings: metadataWarnings });
      } catch (error) { const warning = `${basename(requestedPath)}: ${error instanceof Error ? error.message : String(error)}`; effect.outcome = 'warning'; effect.warning = warning; warnings.push(warning); report(); }
    }
    return { imported, warnings };
  }

  /** One admitted source consumer retains full-source buffers until its work settles. */
  private queueSourceRead<T>(read: () => Promise<T>, cleanup?: () => void, capacityMessage = 'Source read queue is full; retry after current reads finish.'): Promise<T> {
    if (this.pendingSourceReads >= 32) return Promise.reject(new Error(capacityMessage));
    this.pendingSourceReads++;
    const request = this.sourceReadQueue.then(read).finally(() => { this.pendingSourceReads--; cleanup?.(); });
    this.sourceReadQueue = request.catch(() => undefined);
    return request;
  }

  waveform(projectId: Id, assetId: Id): Promise<AudioWaveform> {
    if (typeof projectId !== 'string' || typeof assetId !== 'string') return Promise.reject(new Error('Waveforms require a project and asset ID.'));
    const requested = this.projects.getProject(projectId)?.assets[assetId];
    const key = JSON.stringify([projectId, assetId, requested?.revision, requested?.sha256]); const existing = this.waveformRequests.get(key); if (existing) return existing;
    if (this.pendingSourceReads >= 32) return Promise.reject(new Error('Waveform queue is full; retry after current reads finish.'));
    const request = this.queueSourceRead(async () => {
      const project = this.projects.getProject(projectId); const asset = project?.assets[assetId];
      if (!project || !asset) throw new Error('Audio asset does not exist.');
      if (asset.mimeType !== 'audio/wav') throw new Error('Source waveforms currently require PCM/float WAV.');
      const source = this.projects.getAssetSource(projectId, assetId); if (!source) throw new Error('Audio source is unavailable.');
      const bytes = await readBoundedWavBytes(source, 256 * 1024 * 1024);
      const header = inspectWav(bytes);
      if (header.channels < 1 || header.channels > 2 || header.sampleRate < 8000 || header.sampleRate > 192000 || !header.frames) throw new Error('Waveforms require nonempty mono/stereo WAV at 8–192 kHz.');
      assertVerifiedWavPcmCapacity(header, asset.name);
      const decoded = decodeWav(bytes);
      const framesPerBin = Math.max(1, Math.ceil(decoded.frames / 1024));
      const peaks = new Array<number>(Math.ceil(decoded.frames / framesPerBin)).fill(0);
      for (const channel of decoded.data) for (let frame = 0; frame < decoded.frames; frame++) {
        const value = channel[frame]; if (!Number.isFinite(value)) throw new Error('WAV contains non-finite samples.');
        const bin = Math.floor(frame / framesPerBin); peaks[bin] = Math.max(peaks[bin], Math.abs(value));
      }
      return { projectId, assetId, assetRevision: asset.revision, assetSha256: asset.sha256, sourceSha256: createHash('sha256').update(bytes).digest('hex'), sampleRate: decoded.sampleRate, frames: decoded.frames, channels: decoded.channels, framesPerBin, peaks };
    }, () => { this.waveformRequests.delete(key); }, 'Waveform queue is full; retry after current reads finish.');
    this.waveformRequests.set(key, request);
    return request;
  }

  processedWaveform(value: unknown): Promise<ProcessedAudioWaveform> {
    let selection: ProcessedAudioWaveformRequest; try { selection = parseProcessedWaveformRequest(value); } catch (error) { return Promise.reject(error); }
    const key = JSON.stringify(selection); const existing = this.processedWaveformRequests.get(key); if (existing) return existing;
    if (this.pendingSourceReads >= 32) return Promise.reject(new Error('Source read queue is full; retry after current reads finish.'));
    const request = this.queueSourceRead(async () => {
      const project = this.projects.getProject(selection.projectId); const clip = project?.clips[selection.clipId];
      if (!project || project.revision !== selection.expectedProjectRevision || clip?.kind !== 'audio' || clip.revision !== selection.expectedClipRevision) throw new Error('Audio clip or project changed. Refresh its processed waveform.');
      const asset = project.assets[clip.assetId]; if (!asset || !['audio', 'audition'].includes(asset.kind) || asset.mimeType !== 'audio/wav') throw new Error('Processed waveforms require an existing audio/audition WAV.');
      if (asset.revision !== selection.expectedAssetRevision || asset.sha256.toLowerCase() !== selection.expectedAssetSha256.toLowerCase()) throw new Error('Audio source changed. Refresh its processed waveform.');
      const source = this.projects.getAssetSource(project.id, asset.id); if (!source) throw new Error('Audio source is unavailable.');
      const decoded = await this.readVerifiedWav(source, asset); const result = processedClipPeaks(project, clip, decoded);
      if (this.projects.getProject(project.id)?.revision !== project.revision || !isDeepStrictEqual(this.projects.getProject(project.id)?.assets[asset.id], asset) || this.projects.getAssetSource(project.id, asset.id) !== source) throw new Error('Audio clip/project/source changed while rendering the processed waveform. Refresh it.');
      return { projectId: project.id, projectRevision: project.revision, clipId: clip.id, clipRevision: clip.revision, assetId: asset.id, assetRevision: asset.revision, assetSha256: asset.sha256, sourceSha256: asset.sha256, sampleRate: project.settings.sampleRate, channels: 2, startTick: clip.startTick, endTick: clip.startTick + clip.durationTicks, ...result };
    }, () => this.processedWaveformRequests.delete(key));
    this.processedWaveformRequests.set(key, request); return request;
  }

  findSourceTrim(value: unknown): Promise<AudioTrimResult> {
    let selection: AudioTrimRequest; try { selection = parseAudioTrimRequest(value); } catch (error) { return Promise.reject(error); }
    const key = JSON.stringify(selection); const existing = this.trimRequests.get(key); if (existing) return existing;
    if (this.pendingSourceReads >= 32) return Promise.reject(new Error('Source read queue is full; retry after current reads finish.'));
    const request = this.queueSourceRead(async () => {
      const project = this.projects.getProject(selection.projectId); const asset = project?.assets[selection.assetId];
      if (!asset || !['audio', 'audition'].includes(asset.kind) || asset.mimeType !== 'audio/wav') throw new Error('Source trimming requires an existing audio/audition WAV.');
      if (asset.revision !== selection.expectedAssetRevision || asset.sha256.toLowerCase() !== selection.expectedAssetSha256.toLowerCase()) throw new Error('Audio source changed. Find a new trim proposal.');
      if (!Number.isSafeInteger(asset.durationSamples) || asset.durationSamples! < selection.sourceEndFrame) throw new Error('Recorded source frames are unavailable or outside the selected range.');
      const source = this.projects.getAssetSource(selection.projectId, selection.assetId); if (!source) throw new Error('Audio source is unavailable.');
      const decoded = await this.readVerifiedWav(source, asset);
      if (decoded.frames !== asset.durationSamples || decoded.sampleRate !== asset.sampleRate || decoded.channels !== asset.channels) throw new Error('Recorded WAV frame/rate/channel metadata does not match the verified source. Reimport the WAV.');
      const result = findQuietEdges(decoded, selection);
      if (!isDeepStrictEqual(this.projects.getProject(selection.projectId)?.assets[selection.assetId], asset) || this.projects.getAssetSource(selection.projectId, selection.assetId) !== source) throw new Error('Audio source changed while finding trim edges. Find a new proposal.');
      return { request: selection, sourceSha256: asset.sha256, sampleRate: decoded.sampleRate, channels: decoded.channels, frames: decoded.frames, ...result };
    }, () => this.trimRequests.delete(key));
    this.trimRequests.set(key, request); return request;
  }

  async analyze(projectId: Id, assetId: Id, actor: Actor = HUMAN_ACTOR): Promise<{ analysis: AudioAnalysis; analysisAssetId: Id; waveformAssetId: Id; spectrogramAssetId: Id }> {
    const project = this.projects.getProject(projectId), captured = project?.assets[assetId], asset = captured && structuredClone(captured); if (!project || !asset) throw new Error('Audio asset does not exist.'); const source = this.projects.getAssetSource(projectId, assetId); if (!source) throw new Error('Audio source is unavailable.');
    if (asset.mimeType !== 'audio/wav') throw new Error('Compressed-media analysis requires the native audio service; this build only analyzes WAV directly.');
    return this.queueSourceRead(async () => {
      if (!isDeepStrictEqual(this.projects.getProject(projectId)?.assets[assetId], asset) || this.projects.getAssetSource(projectId, assetId) !== source) throw new Error('Audio asset changed while analysis was queued; analyze it again.');
      const decoded = await this.readVerifiedWav(source, asset, true); const analysis = analyzePcm(decoded, assetId); const outputs = await Promise.all([this.writeManaged('analysis', `${asset.sha256}.analysis.json`, Buffer.from(`${JSON.stringify(analysis)}\n`), 'application/json', actor), this.writeManaged('analysis', `${asset.sha256}.waveform.svg`, Buffer.from(waveformSvg(asset.name, analysis.waveform)), 'image/svg+xml', actor), this.writeManaged('analysis', `${asset.sha256}.spectrogram.svg`, Buffer.from(spectrogramSvg(asset.name, decoded)), 'image/svg+xml', actor)]);
      const tx: ProjectTransaction = { id: createId('tx'), clientOperationId: createId('analysis'), projectId, actor, label: `Analyze ${asset.name}`, createdAt: nowIso(), operations: outputs.map(({ asset: output }) => ({ kind: 'asset.add' as const, asset: output })), checkpointPolicy: 'none' }; const result = await this.projects.applyDerived(projectId, current => {
        if (!isDeepStrictEqual(current.assets[assetId], asset) || this.projects.getAssetSource(projectId, assetId) !== source) throw new Error('Audio asset changed while analysis was being prepared; analyze it again.');
        return tx;
      }, actor); if (result.status !== 'committed') throw new Error(result.message ?? 'Analysis transaction failed.');
      for (const output of outputs) this.projects.registerAssetSource(output.asset.id, output.path); return { analysis, analysisAssetId: outputs[0].asset.id, waveformAssetId: outputs[1].asset.id, spectrogramAssetId: outputs[2].asset.id };
    });
  }

  async createAudioClip(projectId: Id, assetId: Id, trackId: Id | undefined, startTick: number, actor: Actor = HUMAN_ACTOR): Promise<AudioClip> {
    const project = this.projects.getProject(projectId), captured = project?.assets[assetId], asset = captured && structuredClone(captured);
    if (!project || !asset || (asset.kind !== 'audio' && (asset.kind !== 'audition' || asset.mimeType !== 'audio/wav'))) throw new Error('Audio asset does not exist.');
    const source = this.projects.getAssetSource(projectId, assetId);
    if (asset.mimeType === 'audio/wav' && !source) throw new Error('Audio source is unavailable.');
    const place = async (): Promise<AudioClip> => {
      if (asset.mimeType === 'audio/wav' && (!isDeepStrictEqual(this.projects.getProject(projectId)?.assets[assetId], asset) || this.projects.getAssetSource(projectId, assetId) !== source)) throw new Error('Audio asset changed while WAV placement was queued; place it again.');
      let durationSamples = asset.durationSamples; let sampleRate = asset.sampleRate;
      if (asset.mimeType === 'audio/wav') {
        if (!source) throw new Error('Audio source is unavailable.');
        const decoded = await this.readVerifiedWav(source, asset);
        if (decoded.data.some(channel => channel.some(sample => !Number.isFinite(sample)))) throw new Error('WAV contains non-finite samples.');
        durationSamples = decoded.frames; sampleRate = decoded.sampleRate;
      }
      if (!durationSamples || !sampleRate || !Number.isSafeInteger(durationSamples) || !Number.isFinite(sampleRate) || sampleRate <= 0) throw new Error('Audio duration or sample rate is unavailable; import a valid audio source before placing it.');
      startTick = Math.max(0, Math.round(startTick));
      const sourceSeconds = durationSamples / sampleRate; const sourceDurationSamples = durationSamples;
      let clip!: AudioClip;
      const result = await this.projects.applyDerived(projectId, current => {
        if (!isDeepStrictEqual(current.assets[assetId], asset) || this.projects.getAssetSource(projectId, assetId) !== source) throw new Error('Audio asset changed while it was being read; place it again.');
        if (trackId !== undefined && current.tracks[trackId]?.kind !== 'audio') throw new Error('Choose an audio track for WAV placement.');
        const newTrack = trackId === undefined ? createTrack('audio', asset.name.replace(/\.[^.]+$/, ''), '#06b6d4', actor) : undefined;
        const durationTicks = Math.max(1, endTickAfterSeconds(current, startTick, sourceSeconds) - startTick);
        clip = { ...entityBase('clip', actor), kind: 'audio', trackId: trackId ?? newTrack!.id, assetId, name: asset.name.replace(/\.[^.]+$/, ''), color: '#06b6d4', startTick, durationTicks, muted: false, gainDb: 0, fadeIn: { durationTicks: 0, curve: 'equal-power' }, fadeOut: { durationTicks: 0, curve: 'equal-power' }, loopEnabled: false, sourceStartSample: 0, sourceDurationSamples, transposeSemitones: 0, stretchMode: 'repitch', reverse: false, warpMarkers: [] };
        const operations: ProjectOperation[] = [...(newTrack ? [{ kind: 'track.add' as const, track: newTrack, index: rootTrackInsertionIndex(current) }] : []), { kind: 'clip.add', clip }];
        return { id: createId('tx'), clientOperationId: createId('place-media'), projectId, actor, label: `Place ${clip.name}`, createdAt: nowIso(), operations, checkpointPolicy: 'none' };
      }, actor);
      if (result.status !== 'committed') throw new Error(result.message ?? 'Clip could not be placed.');
      return clip;
    };
    return asset.mimeType === 'audio/wav' ? this.queueSourceRead(place) : place();
  }

  private async readVerifiedWav(source: string, asset: MediaAsset, checkLoudnessFormat = false): Promise<DecodedWav> {
    const bytes = await readBoundedWavBytes(source, MAX_VERIFIED_WAV_FILE_BYTES, asset.byteLength, wavFileCapacityMessage(MAX_VERIFIED_WAV_FILE_BYTES, asset.name));
    if (createHash('sha256').update(bytes).digest('hex') !== asset.sha256.toLowerCase()) throw new Error('WAV source no longer matches its recorded asset identity. Reimport the file before using it.');
    const header = inspectWav(bytes);
    if (checkLoudnessFormat) assertLoudnessSourceFormat(header);
    assertVerifiedWavPcmCapacity(header, asset.name);
    return decodeWav(bytes);
  }

  private async writeManaged(kind: 'analysis' | 'audition', name: string, data: Buffer, mimeType: string, actor: Actor): Promise<{ asset: MediaAsset; path: string }> { const sha256 = createHash('sha256').update(data).digest('hex'); const path = join(this.root, kind, sha256); await atomicWriteFile(path, data); const asset: MediaAsset = { ...entityBase('asset', actor), kind, name, mimeType, sha256, byteLength: data.byteLength, storage: 'managed-cache', externalPath: path, source: 'system' }; return { asset, path }; }
}
