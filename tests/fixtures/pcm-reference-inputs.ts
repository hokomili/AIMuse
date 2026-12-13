import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { AIMuseProject, AudioClip, Device, DeviceParameter, MidiClip, Track } from '@aimuse/core';
import { REFERENCE_RATE, referenceClicks, referenceDelay, referenceDetector, type ReferencePcm } from './pcm-reference-oracle';

const timestamp = '2026-01-01T00:00:00.000Z';
const actor = { id: 'human-reference', kind: 'human' as const, name: 'Source reference', color: '#fff' };
const entity = (id: string) => ({ id, revision: 0, createdAt: timestamp, updatedAt: timestamp, createdBy: actor.id, updatedBy: actor.id });
function track(id: string, kind: Track['kind']): Track {
  return { ...entity(id), kind, name: id, color: '#fff', clipIds: [], deviceIds: [], automationLaneIds: [], childTrackIds: [], gainDb: 0, pan: 0, mute: false, solo: false, armed: false, frozen: false, collapsed: false, routing: { monitor: 'auto', ...(kind === 'master' ? {} : { outputTrackId: 'master' }) } };
}
function project(kind: string): AIMuseProject {
  return {
    format: 'AIMuse', schemaVersion: 1, id: `reference-${kind}`, revision: 0, name: kind, kind: 'song', createdAt: timestamp, updatedAt: timestamp, createdBy: actor, dirty: false,
    settings: { sampleRate: REFERENCE_RATE, channelLayout: 'stereo', ppq: 960, recordBitDepth: 24, countInBars: 1, metronomeEnabled: true, defaultCrossfadeTicks: 120, masterLufsTarget: -14 },
    tempoEvents: { tempo: { ...entity('tempo'), tick: 0, bpm: 120, curve: 'step' } }, tempoOrder: ['tempo'],
    timeSignatureEvents: { meter: { ...entity('meter'), tick: 0, numerator: 4, denominator: 4 } }, timeSignatureOrder: ['meter'],
    tracks: { source: track('source', 'audio'), master: track('master', 'master') }, trackOrder: ['source', 'master'],
    clips: {}, markers: {}, markerOrder: [], sections: {}, sectionOrder: [], lyrics: '', takeLanes: {}, compSegments: {}, devices: {}, sends: {}, sidechains: {}, automationLanes: {}, assets: {}, provenance: {}, sfxDeliverables: {}, checkpoints: {}, variants: {}, activity: [],
  };
}
function clipBase(id: string, trackId: string, durationTicks: number) {
  return { ...entity(id), trackId, name: id, color: '#fff', startTick: 0, durationTicks, muted: false, gainDb: 0, fadeIn: { durationTicks: 0, curve: 'linear' as const }, fadeOut: { durationTicks: 0, curve: 'linear' as const }, loopEnabled: false };
}
function device(p: AIMuseProject, kind: Device['builtinKind'], values: Record<string, number> = {}): Device {
  const parameters = Object.fromEntries(Object.entries(values).map(([id, value]) => [id, { id, name: id, value, defaultValue: value, min: value, max: value, automatable: false } satisfies DeviceParameter]));
  const d: Device = { ...entity('instrument'), trackId: 'source', format: 'builtin', builtinKind: kind, name: kind!, bypassed: false, degraded: false, latencySamples: 0, parameters };
  p.devices[d.id] = d; p.tracks.source.deviceIds.push(d.id); return d;
}

// Inputs use integer PCM16 RIFF, deliberately different from the float-output oracle.
function inputWave(samples: ReferencePcm) {
  const channels = samples.length, frames = samples[0].length, bytes = Buffer.alloc(44 + channels * frames * 2);
  bytes.write('RIFF'); bytes.writeUInt32LE(bytes.length - 8, 4); bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(channels, 22); bytes.writeUInt32LE(REFERENCE_RATE, 24);
  bytes.writeUInt32LE(REFERENCE_RATE * channels * 2, 28); bytes.writeUInt16LE(channels * 2, 32); bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36); bytes.writeUInt32LE(channels * frames * 2, 40);
  for (let frame = 0; frame < frames; frame++) for (let channel = 0; channel < channels; channel++) {
    const value = samples[channel][frame] * 32768;
    if (!Number.isInteger(value) || value < -32768 || value > 32767) throw new Error('Reference inputs must be exactly representable PCM16.');
    bytes.writeInt16LE(value, 44 + (frame * channels + channel) * 2);
  }
  return bytes;
}
export interface PcmReferenceFixture {
  project: AIMuseProject;
  options: { endTick: number; startTick?: number; analysisOnly?: boolean; playbackMetronome?: boolean; trackIds?: string[] };
  expected: ReferencePcm;
  warnings: string[];
  inputs: { path: string; bytes: Buffer }[];
}
export const RENDER_REFERENCE_KINDS = ['stereo', 'range-delay', 'mono-range', 'metronome', 'prefader-send', 'isolated-detector', 'analysis'] as const;
export const BANK_REFERENCE_KINDS = ['sampler-root', 'sampler-zones', 'sampler-loop-range', 'drum-layers', 'drum-shared', 'analysis'] as const;
const sequence = (frames: number): ReferencePcm => [
  Array.from({ length: frames }, (_, i) => [0.125, -0.25, 0.5, 0.75, -0.5, 0, 0.25, -0.125][i % 8]),
  Array.from({ length: frames }, (_, i) => [-0.25, 0.125, 0.375, -0.5, 0.625, 0, -0.125, 0.5][i % 8]),
];
async function fresh(kind: string, root: string): Promise<{ fixture: PcmReferenceFixture; asset(id: string, data: ReferencePcm): Promise<string> }> {
  await mkdir(root, { recursive: true, mode: 0o700 });
  const folder = await mkdtemp(join(root, `${kind}-`));
  const fixture: PcmReferenceFixture = { project: project(kind), options: { endTick: 4 }, expected: [], warnings: [], inputs: [] };
  return { fixture, async asset(id, data) {
    const bytes = inputWave(data), path = join(folder, `${id}.wav`); await writeFile(path, bytes, { flag: 'wx' }); fixture.inputs.push({ path, bytes });
    fixture.project.assets[id] = { ...entity(id), kind: 'audio', name: id, mimeType: 'audio/wav', sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length, storage: 'linked', externalPath: path, sampleRate: REFERENCE_RATE, channels: data.length, durationSamples: data[0].length, source: 'import' };
    return id;
  } };
}
function audio(p: AIMuseProject, assetId: string, trackId = 'source', durationTicks = 4) {
  const c: AudioClip = { ...clipBase(`clip-${trackId}`, trackId, durationTicks), kind: 'audio', assetId, sourceStartSample: 0, sourceDurationSamples: p.assets[assetId].durationSamples!, transposeSemitones: 0, stretchMode: 'repitch', reverse: false, warpMarkers: [] };
  p.clips[c.id] = c; p.tracks[trackId].clipIds.push(c.id);
}
function midi(p: AIMuseProject, notes: [number, number, number, number][] = [[0, 8, 60, 1]]) {
  p.tracks.source.kind = 'instrument';
  const events = notes.map(([startTick, durationTicks, pitch, velocity], i) => ({ ...entity(`note-${i}`), startTick, durationTicks, pitch, velocity, releaseVelocity: 0, channel: 0, probability: 1 }));
  const c: MidiClip = { ...clipBase('midi-phrase', 'source', 8), kind: 'midi', notes: Object.fromEntries(events.map(note => [note.id, note])), noteOrder: events.map(note => note.id), controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] };
  p.clips[c.id] = c; p.tracks.source.clipIds.push(c.id);
}

export async function rendererReference(kind: typeof RENDER_REFERENCE_KINDS[number], root: string): Promise<PcmReferenceFixture> {
  const h = await fresh(kind, root), f = h.fixture, p = f.project;
  if (kind === 'metronome') { f.options = { endTick: 1000, playbackMetronome: true }; f.expected = referenceClicks(); return f; }
  if (kind === 'isolated-detector') {
    audio(p, await h.asset('program', [Array<number>(100).fill(0.125)]));
    p.tracks.key = track('key', 'audio'); p.trackOrder.splice(1, 0, 'key');
    const key = Array<number>(100).fill(0); key[99] = 0.5; audio(p, await h.asset('key-wave', [key]), 'key');
    const d = device(p, 'compressor', { threshold: -60, ratio: 4, attack: 0.001, release: 0.1 });
    p.sidechains.detector = { ...entity('detector'), sourceTrackId: 'key', destinationDeviceId: d.id, busIndex: 0, enabled: true };
    f.options.trackIds = ['source']; f.expected = referenceDetector(); return f;
  }
  if (kind === 'range-delay') {
    const input = [Array<number>(200).fill(0), Array<number>(200).fill(0)]; input[0][0] = 0.5; input[1][0] = -0.25; input[0][13] = -0.125; input[1][13] = 0.5;
    audio(p, await h.asset('pulses', input), 'source', 8); device(p, 'delay', { time: 0.001, feedback: 0.5, mix: 0.5 });
    f.options = { startTick: 1, endTick: 8 }; f.expected = referenceDelay(input).map(channel => channel.slice(25)); return f;
  }
  if (kind === 'analysis') {
    const input = [Array<number>(100).fill(0), Array<number>(100).fill(0)]; input[0][0] = 0.5; input[0][50] = -0.25; input[1][25] = -0.25; input[1][75] = 0.125;
    audio(p, await h.asset('analysis-pulses', input)); f.options.analysisOnly = true; f.expected = input; return f;
  }
  const input = sequence(100); audio(p, await h.asset('stereo-sequence', input)); f.expected = input;
  if (kind === 'mono-range') { p.settings.channelLayout = 'mono'; f.options.startTick = 1; f.expected = [input[0].slice(25).map((left, i) => (left + input[1][i + 25]) / 2)]; }
  if (kind === 'prefader-send') {
    p.tracks.source.gainDb = 20 * Math.log10(0.5); p.tracks.aux = track('aux', 'aux'); p.trackOrder.splice(1, 0, 'aux');
    p.sends.send = { ...entity('send'), sourceTrackId: 'source', destinationTrackId: 'aux', gainDb: 0, preFader: true, enabled: true };
    f.expected = input.map(channel => channel.map(value => value * 1.5));
  }
  return f;
}

export async function bankReference(kind: typeof BANK_REFERENCE_KINDS[number], root: string): Promise<PcmReferenceFixture> {
  const h = await fresh(`bank-${kind}`, root), f = h.fixture, p = f.project;
  f.options.endTick = kind === 'analysis' ? 4 : 8;
  f.expected = [Array<number>(f.options.endTick * 25).fill(0), Array<number>(f.options.endTick * 25).fill(0)];
  // At integer source rate, authored zero attack retains one onset frame at 0.
  const place = (data: ReferencePcm, start: number, velocity: number) => {
    for (let c = 0; c < 2; c++) for (let age = 1; age < data[0].length && start + age < f.expected[c].length; age++) f.expected[c][start + age] = Math.fround(f.expected[c][start + age] + data[Math.min(c, data.length - 1)][age] * velocity);
  };
  if (kind === 'drum-layers' || kind === 'drum-shared') {
    const d = device(p, 'drum-rack', { gain: 0 });
    if (kind === 'drum-shared') {
      const input = [sequence(64)[0]], id = await h.asset('shared-hit', input);
      d.drumRack = { pads: [{ note: 60, assetId: id }, { note: 61, assetId: id }] };
      midi(p, [[0, 1, 60, 0.5], [1, 1, 61, 0.75]]); place(input, 0, 0.5); place(input, 25, 0.75);
    } else {
      const low = [sequence(64)[0]], high = [sequence(48)[1]];
      const baseId = await h.asset('base-not-selected', [[0.875, 0.875]]), lowId = await h.asset('soft-hit', low), highId = await h.asset('hard-hit', high);
      d.drumRack = { pads: [{ note: 60, assetId: baseId, velocityLayers: [{ assetId: lowId, lower: 0, upper: 0.5 }, { assetId: highId, lower: 0.5, upper: 1 }] }] };
      midi(p, [[0, 1, 60, 0.25], [4, 1, 60, 0.75], [6, 1, 99, 1]]); place(low, 0, 0.25); place(high, 100, 0.75);
      f.warnings = ['midi-phrase: unmapped Drum Rack note 99 is silent.'];
    }
    return f;
  }
  const d = device(p, 'sampler', { gain: 0, attack: 0, release: 0 }); midi(p);
  if (kind === 'sampler-zones') {
    const low = [sequence(64)[0]], high = sequence(32);
    const baseId = await h.asset('base-not-selected', [[0.875, 0.875]]), lowId = await h.asset('low-zone', low), highId = await h.asset('high-zone', high);
    d.sampler = { assetId: baseId, rootNote: 60, keyZones: [{ assetId: lowId, rootNote: 60, lowerKey: 60, upperKey: 63 }, { assetId: highId, rootNote: 72, lowerKey: 72, upperKey: 75 }] };
    p.tracks.source.clipIds = []; delete p.clips['midi-phrase']; midi(p, [[0, 4, 60, 0.5], [3, 4, 72, 0.75]]); place(low, 0, 0.5); place(high, 75, 0.75);
  } else if (kind === 'sampler-loop-range') {
    const id = await h.asset('region', [[0.875, -0.875, 0.125, 0.25, -0.5, 0.5, 0.75, -0.75]]);
    d.sampler = { assetId: id, rootNote: 60, sourceStartSample: 2, sourceDurationSamples: 4, reverse: true, loopEnabled: true };
    const period = [0.5, -0.5, 0.25, 0.125];
    f.expected = [0, 1].map(() => Array.from({ length: 200 }, (_, frame) => frame === 0 ? 0 : period[frame % 4]));
  } else {
    const input = kind === 'analysis' ? [Array<number>(100).fill(0)] : sequence(80);
    if (kind === 'analysis') { input[0][25] = 0.5; input[0][75] = -0.25; f.options.analysisOnly = true; }
    d.sampler = { assetId: await h.asset('root-sample', input), rootNote: 60 }; place(input, 0, 1);
  }
  return f;
}
