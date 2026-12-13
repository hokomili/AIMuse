import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { applyProjectTransaction, createProject, entityBase, ticksToSamples, type AIMuseProject, type AutomationLane, type Device, type MediaAsset, type MidiClip } from '@aimuse/core';
import { makeBuiltinDevice, transaction } from '../../src/renderer/editor-helpers';
import { loadSamplerBank } from '../../src/main/sampler-renderer';
import * as wavSource from '../../src/main/render-wav-source';
import { RENDER_CACHE_VERSION, renderProjectToWav } from '../../src/main/project-renderer';
import { decodeWav, encodeFloat32Wav } from '../../src/main/wav';
import { packProjectFolder, readProjectFolder, saveProjectFolder, unpackProjectPack } from '../../src/main/persistence';
import { dawProjectXml } from '../../src/main/dawproject-xml';
import { playbackCacheKey } from '../../src/main/playback-cache-key';

describe('Sampler static zone level and tuning shared PCM', () => {
  let root: string, sequence = 0, outputSequence = 0;
  beforeAll(async () => { root = process.env.AIMUSE_SAMPLER_ZONE_LEVEL_EVIDENCE_DIR ?? await mkdtemp(join(tmpdir(), 'aimuse-sampler-zone-level-')); await mkdir(root, { recursive: true }); });
  afterEach(() => vi.restoreAllMocks());
  async function fixture() {
    const directory = join(root, 'fixture-' + sequence++); await mkdir(directory); const project = createProject('song'), track = project.tracks[project.trackOrder[0]], sources = [];
    for (const [name, left, right] of [['base', 0.4, 0], ['zone', 0.25, -0.25]] as const) {
      const pcm = [new Float32Array(1024).fill(left), new Float32Array(1024).fill(right)], bytes = encodeFloat32Wav(pcm, 48000), path = join(directory, name + '.wav'); await writeFile(path, bytes);
      const asset: MediaAsset = { ...entityBase('asset'), kind: 'audio', name: name + '.wav', mimeType: 'audio/wav', sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length, storage: 'managed-cache', externalPath: path, sampleRate: 48000, channels: 2, durationSamples: 1024 }; project.assets[asset.id] = asset; sources.push({ asset, path, bytes });
    }
    const device = makeBuiltinDevice(track.id, 'sampler'); device.parameters.attack.value = 0; device.parameters.release.value = 0.2;
    device.sampler = { assetId: sources[0].asset.id, rootNote: 60, keyZones: [{ assetId: sources[1].asset.id, rootNote: 60, lowerKey: 60, upperKey: 60 }] }; project.devices[device.id] = device; track.deviceIds.push(device.id);
    const note = { ...entityBase('note'), pitch: 60, startTick: 0, durationTicks: 960, channel: 0, velocity: 1, releaseVelocity: 0.5, probability: 1 };
    const clip: MidiClip = { ...entityBase('clip'), kind: 'midi', name: 'Zone level notes', trackId: track.id, startTick: 0, durationTicks: 1920, color: track.color, gainDb: 0, muted: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, notes: { [note.id]: note }, noteOrder: [note.id], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] }; project.clips[clip.id] = clip; track.clipIds.push(clip.id); return { project, track, device, clip, note, sources, zone: device.sampler.keyZones![0] };
  }
  async function render(project: AIMuseProject, startTick = 0) { const destination = join(root, 'output-' + outputSequence++ + '.wav'); await renderProjectToWav({ project, destination, startTick, endTick: 1920 }); const bytes = await readFile(destination); return { bytes, data: decodeWav(bytes).data }; }
  function legacy(h: Awaited<ReturnType<typeof fixture>>, gainDb = 0, tune = 0) { const p = structuredClone(h.project); p.devices[h.device.id].sampler = { assetId: h.zone.assetId, rootNote: h.zone.rootNote - tune }; (p.clips[h.clip.id] as MidiClip).gainDb += gainDb; return p; }
  function close(actual: Float32Array[], expected: Float32Array[]) { for (let c = 0; c < 2; c++) { expect(actual[c].length).toBe(expected[c].length); let error = 0; for (let i = 0; i < actual[c].length; i++) error = Math.max(error, Math.abs(actual[c][i] - expected[c][i])); expect(error).toBeLessThan(3e-7); } }
  it('renders static zone level against an independent legacy clip gain without changing source or base', async () => {
    const h = await fixture(), before = structuredClone(h.project); Object.assign(h.zone, { gainDb: -6.5 }); const actual = await render(h.project); close(actual.data, (await render(legacy(h, -6.5))).data); expect(actual.data[0][100]).toBeCloseTo(0.25 * 10 ** (-6.5 / 20), 7); expect(h.device.sampler).toEqual({ ...before.devices[h.device.id].sampler, keyZones: [h.zone] }); for (const s of h.sources) expect(await readFile(s.path)).toEqual(s.bytes);
  });
  it.each([-12, 12])('repitches %s semitones against an independent root and changes only source EOF duration', async tuneSemitones => { const h = await fixture(); Object.assign(h.zone, { tuneSemitones }); const actual = await render(h.project); expect(actual.data).toEqual((await render(legacy(h, 0, tuneSemitones))).data); const end = Math.ceil(1024 / 2 ** (tuneSemitones / 12)); expect(actual.data[0][end - 1]).not.toBe(0); expect(actual.data[0].slice(end).every(x => x === 0)).toBe(true); expect(h.note.durationTicks).toBe(960); expect(h.clip.durationTicks).toBe(1920); });
  it.each([-0.5, 0.5])('retains fractional %s-semitone traversal and analytical one-shot EOF without rounding', async tuneSemitones => { const h = await fixture(); Object.assign(h.zone, { tuneSemitones }); const actual = await render(h.project), end = Math.ceil(1024 / 2 ** (tuneSemitones / 12)); expect(actual.data[0][end - 1]).not.toBe(0); expect(actual.data[0].slice(end).every(x => x === 0)).toBe(true); expect(actual.data[0][100]).toBeCloseTo(0.25, 5); expect(end).not.toBe(1024); });
  it('preserves omitted and explicit zero complete WAV bytes, including base/gap region behavior', async () => {
    const h = await fixture(); Object.assign(h.device.sampler!, { sourceStartSample: 100, sourceDurationSamples: 256, reverse: true, loopEnabled: true, loopCrossfadeSamples: 64 }); const gap = { ...h.note, ...entityBase('note'), pitch: 61, startTick: 80, velocity: 0.5 }; h.clip.notes[gap.id] = gap; h.clip.noteOrder.push(gap.id); const original = await render(h.project); Object.assign(h.zone, { gainDb: 0, tuneSemitones: 0 }); expect((await render(h.project)).bytes).toEqual(original.bytes); expect((await render(h.project, 79)).data).toEqual(original.data.map(c => c.slice(ticksToSamples(h.project, 79))));
  });
  it('retains authored source selection, shared gain/envelope automation, bend/controllers, cycles and crop history', async () => {
    const h = await fixture(); Object.assign(h.zone, { lowerKey: 40, upperKey: 80, gainDb: -6, tuneSemitones: 3 }); h.note.pitch = 80; h.note.velocity = 0.5; h.clip.loopEnabled = true; h.clip.loopLengthTicks = 480; h.device.parameters.attack.value = 0.001;
    for (const [controller, tick, value] of [[7, 0, 0.5], [11, 8, 0.3], [64, 0, 1]]) { const cc = { ...entityBase('cc'), channel: 0, controller, tick, value }; h.clip.controls[cc.id] = cc; h.clip.controlOrder.push(cc.id); }
    for (const [tick, value] of [[0, 1], [4, -1]]) { const bend = { ...entityBase('bend'), channel: 0, tick, value }; h.clip.pitchBends[bend.id] = bend; h.clip.pitchBendOrder.push(bend.id); }
    for (const [parameterId, value] of [['gain', -12], ['attack', 0.002], ['release', 0.06]] as const) { const point = { ...entityBase('point'), tick: 4, value: (value - h.device.parameters[parameterId].min) / (h.device.parameters[parameterId].max - h.device.parameters[parameterId].min), curve: 'hold' as const }; const lane: AutomationLane = { ...entityBase('lane'), trackId: h.track.id, target: { kind: 'device', deviceId: h.device.id, parameterId }, visible: true, armed: false, points: { [point.id]: point }, pointOrder: [point.id] }; h.project.automationLanes[lane.id] = lane; }
    const actual = await render(h.project); close(actual.data, (await render(legacy(h, -6, 3))).data); expect((await render(h.project, 3)).data).toEqual(actual.data.map(c => c.slice(ticksToSamples(h.project, 3)))); expect(h.zone.assetId).toBe(h.sources[1].asset.id);
  });
  it('keeps simultaneous zones independent while reading a shared WAV once per asset ID', async () => {
    const h = await fixture(); h.device.sampler!.assetId = h.zone.assetId; Object.assign(h.zone, { gainDb: -6, tuneSemitones: 12 }); const second = { ...h.note, ...entityBase('note'), pitch: 72, velocity: 0.25 }; h.clip.notes[second.id] = second; h.clip.noteOrder.push(second.id); h.device.sampler!.keyZones!.push({ assetId: h.zone.assetId, rootNote: 72, lowerKey: 72, upperKey: 72 }); const spy = vi.spyOn(wavSource, 'readRenderWav'); expect((await loadSamplerBank(h.project, h.device)).sources.size).toBe(1); expect(spy).toHaveBeenCalledOnce(); spy.mockRestore();
    const expected = [new Float32Array(48000), new Float32Array(48000)]; for (const [note, gain, tune] of [[h.note, -6, 12], [second, 0, 0]] as const) { const p = legacy(h, gain, tune); p.devices[h.device.id].sampler!.rootNote = note.pitch - tune; const c = p.clips[h.clip.id] as MidiClip; c.notes = { [note.id]: structuredClone(note) }; c.noteOrder = [note.id]; const audio = await render(p); for (let ch = 0; ch < 2; ch++) for (let i = 0; i < audio.data[ch].length; i++) expected[ch][i] += audio.data[ch][i]; } const actual = await render(h.project); close(actual.data, expected); h.device.sampler!.keyZones!.reverse(); expect((await render(h.project)).bytes).toEqual(actual.bytes);
  });
  it('rejects an unplayed incompatible tuned endpoint before source verification or output replacement', async () => {
    const h = await fixture(); Object.assign(h.zone, { lowerKey: 60, upperKey: 108, tuneSemitones: 0.25 }); const before = structuredClone(h.project), destination = join(root, 'endpoint-retained.wav'); await writeFile(destination, 'retained'); const spy = vi.spyOn(wavSource, 'readRenderWav'); await expect(renderProjectToWav({ project: h.project, destination, endTick: 1920 })).rejects.toThrow(/Sampler source settings/); expect(spy).not.toHaveBeenCalled(); expect(await readFile(destination, 'utf8')).toBe('retained'); expect(h.project).toEqual(before);
  });
  it('retains exact optional fields and sources through Save/Pack/Unpack and detached complete interchange omissions', async () => {
    const h = await fixture(); Object.assign(h.zone, { gainDb: -6.5, tuneSemitones: 0.25 }); const original = await render(h.project), before = structuredClone(h.project); const saved = await saveProjectFolder(h.project, join(root, 'saved'), { appVersion: 'fixture', resolveAssetSource: async asset => asset.externalPath }), loaded = await readProjectFolder(saved.projectPath); expect(loaded.project.devices[h.device.id].sampler).toEqual(h.device.sampler); expect((await render(loaded.project)).bytes).toEqual(original.bytes);
    const packed = await packProjectFolder(saved.projectPath, join(root, 'zone-level.aimusepack')), unpacked = await unpackProjectPack(packed, join(root, 'unpacked')), restored = await readProjectFolder(unpacked); expect(restored.project.devices[h.device.id].sampler).toEqual(h.device.sampler); expect((await render(restored.project)).bytes).toEqual(original.bytes); for (const s of h.sources) expect(await readFile(join(unpacked, restored.project.assets[s.asset.id].relativePath!))).toEqual(s.bytes);
    const report = dawProjectXml(h.project), complete = report.omissions.find(item => item.kind === 'device' && item.sourceId === h.device.id)!; expect(complete.data).toEqual(h.device); (complete.data as Device).sampler!.keyZones![0].gainDb = -12; expect(h.project).toEqual(before);
  });
  it('invalidates playback cache after canonical configuration changes and isolates previous implementation subjects', async () => {
    const h = await fixture(); const before = playbackCacheKey(h.project, RENDER_CACHE_VERSION), sampler = { ...h.device.sampler!, keyZones: [{ ...h.zone, gainDb: -6, tuneSemitones: 0.25 }] }; const result = applyProjectTransaction(h.project, transaction(h.project, 'Zone level/tune', [{ kind: 'device.update', deviceId: h.device.id, expectedRevision: h.device.revision, changes: { sampler } }])); expect(result.project.revision).toBeGreaterThan(h.project.revision); expect(playbackCacheKey(result.project, RENDER_CACHE_VERSION)).not.toBe(before); expect(RENDER_CACHE_VERSION).not.toBe('audio-contract-v46-active-take-lanes'); expect(playbackCacheKey(result.project, RENDER_CACHE_VERSION)).toBe(playbackCacheKey(JSON.parse(JSON.stringify(result.project)), RENDER_CACHE_VERSION));
  });
});
