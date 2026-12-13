import { beforeAll, afterEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createProject, entityBase, ticksToSamples, type AIMuseProject, type AutomationLane, type Device, type MediaAsset, type MidiClip } from '@aimuse/core';
import { makeBuiltinDevice } from '../../src/renderer/editor-helpers';
import * as samplerRenderer from '../../src/main/sampler-renderer';
import * as wavSource from '../../src/main/render-wav-source';
import { renderProjectToWav } from '../../src/main/project-renderer';
import { decodeWav, encodeFloat32Wav } from '../../src/main/wav';
import { packProjectFolder, readProjectFolder, saveProjectFolder, unpackProjectPack } from '../../src/main/persistence';
import { dawProjectXml } from '../../src/main/dawproject-xml';

function close(actual: Float32Array[], expected: Float32Array[]) { for (let c = 0; c < 2; c++) { expect(actual[c].length).toBe(expected[c].length); let error = 0; for (let i = 0; i < actual[c].length; i++) error = Math.max(error, Math.abs(actual[c][i] - expected[c][i])); expect(error).toBeLessThan(3e-7); } }
describe('Sampler full-WAV key-zone shared rendering', () => {
  let root: string, fixtureNumber = 0, outputNumber = 0;
  beforeAll(async () => { root = process.env.AIMUSE_SAMPLER_ZONE_EVIDENCE_DIR ?? await mkdtemp(join(tmpdir(), 'aimuse-sampler-zones-')); await mkdir(root, { recursive: true }); });
  afterEach(() => vi.restoreAllMocks());
  async function fixture() {
    const project = createProject('song'), track = project.tracks[project.trackOrder[0]], directory = join(root, 'fixture-' + fixtureNumber++); await mkdir(directory); const sources = [];
    for (const [name, left, right, length] of [['base', 0.4, 0, 1024], ['low', 0, 0.2, 768], ['high', 0.3, -0.3, 512]] as const) {
      const pcm = [new Float32Array(length).fill(left), new Float32Array(length).fill(right)], bytes = encodeFloat32Wav(pcm, 48000), path = join(directory, name + '.wav'); await writeFile(path, bytes);
      const asset: MediaAsset = { ...entityBase('asset'), kind: 'audio', name: name + '.wav', mimeType: 'audio/wav', sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length, storage: 'managed-cache', externalPath: path, sampleRate: 48000, channels: 2, durationSamples: length }; project.assets[asset.id] = asset; sources.push({ asset, path, bytes, pcm });
    }
    const device = makeBuiltinDevice(track.id, 'sampler'); device.parameters.attack.value = 0; device.parameters.release.value = 0.2;
    device.sampler = { assetId: sources[0].asset.id, rootNote: 60, keyZones: [{ assetId: sources[2].asset.id, rootNote: 84, lowerKey: 80, upperKey: 127 }, { assetId: sources[1].asset.id, rootNote: 24, lowerKey: 0, upperKey: 48 }] }; project.devices[device.id] = device; track.deviceIds.push(device.id);
    const note = { ...entityBase('note'), pitch: 24, startTick: 0, durationTicks: 960, channel: 0, velocity: 1, releaseVelocity: 0.5, probability: 1 };
    const clip: MidiClip = { ...entityBase('clip'), kind: 'midi', name: 'Key-zone notes', trackId: track.id, startTick: 0, durationTicks: 1920, color: track.color, gainDb: 0, muted: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, notes: { [note.id]: note }, noteOrder: [note.id], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] }; project.clips[clip.id] = clip; track.clipIds.push(clip.id); return { project, track, device, clip, note, sources };
  }
  async function render(project: AIMuseProject, startTick = 0) { const destination = join(root, 'output-' + outputNumber++ + '.wav'); await renderProjectToWav({ project, destination, startTick, endTick: 1920 }); return decodeWav(await readFile(destination)).data; }
  function independent(project: AIMuseProject, device: Device, assetId: string, rootNote: number) { const p = structuredClone(project); p.devices[device.id].sampler = { assetId, rootNote }; return p; }
  it('renders key-zone sources at inclusive boundaries and gaps against independent legacy WAV/root voices', async () => {
    const { project, device, note, sources } = await fixture();
    for (const [key, source, rootNote] of [[0, 1, 24], [48, 1, 24], [49, 0, 60], [79, 0, 60], [80, 2, 84], [127, 2, 84]] as const) { note.pitch = key; const actual = await render(project); expect(actual.some(channel => channel.some(value => value !== 0))).toBe(true); expect(actual).toEqual(await render(independent(project, device, sources[source].asset.id, rootNote))); }
    const before = structuredClone(project); device.sampler!.keyZones!.reverse(); expect(await render(project)).toEqual(await render(before));
  });
  it('keeps omitted and empty mappings bit-identical for legacy region/reverse/loop/crossfade and controllers', async () => {
    const { project, device, note, clip } = await fixture(); note.pitch = 60; delete device.sampler!.keyZones; Object.assign(device.sampler!, { sourceStartSample: 100, sourceDurationSamples: 256, reverse: true, loopEnabled: true, loopCrossfadeSamples: 64 });
    const control = { ...entityBase('cc'), tick: 240, controller: 11, value: 0.4, channel: 0 }; clip.controls[control.id] = control; clip.controlOrder.push(control.id); const original = await render(project); device.sampler!.keyZones = []; expect(await render(project)).toEqual(original); expect(await render(project, 239)).toEqual(original.map(channel => channel.slice(ticksToSamples(project, 239))));
  });
  it('selects authored keys before bend/attenuation and does not reselect on later CC or bend changes', async () => {
    const { project, device, clip, note, sources } = await fixture(); note.pitch = 48; note.velocity = 0.25; device.parameters.gain.value = -6;
    for (const [controller, tick, value] of [[7, 0, 0.5], [11, 10, 0.3]]) { const cc = { ...entityBase('cc'), channel: 0, controller, tick, value }; clip.controls[cc.id] = cc; clip.controlOrder.push(cc.id); }
    for (const [tick, value] of [[0, 1], [8, -1]]) { const bend = { ...entityBase('bend'), channel: 0, tick, value }; clip.pitchBends[bend.id] = bend; clip.pitchBendOrder.push(bend.id); }
    expect(await render(project)).toEqual(await render(independent(project, device, sources[1].asset.id, 24)));
  });
  it('uses complete forward one-shots for zones sharing a trimmed reversed looping base and ends pedal-held voices at EOF', async () => {
    const { project, device, clip, note, sources } = await fixture(); note.pitch = 60; note.durationTicks = 1; Object.assign(device.sampler!, { sourceStartSample: 400, sourceDurationSamples: 128, reverse: true, loopEnabled: true, loopCrossfadeSamples: 32, keyZones: [{ assetId: sources[0].asset.id, rootNote: 60, lowerKey: 60, upperKey: 60 }] });
    const cc = { ...entityBase('cc'), channel: 0, tick: 0, controller: 64, value: 1 }; clip.controls[cc.id] = cc; clip.controlOrder.push(cc.id); const actual = await render(project); expect(actual).toEqual(await render(independent(project, device, sources[0].asset.id, 60))); expect(actual[0][100]).toBe(sources[0].pcm[0][100]); expect(actual[0].slice(1024).every(value => value === 0)).toBe(true);
  });
  it('retains shared gain/envelope automation, CC64, overlapping voices, cycles, absolute ticks and crop history', async () => {
    const { project, device, clip, note, sources } = await fixture(); clip.loopEnabled = true; clip.loopLengthTicks = 480; note.durationTicks = 60; note.velocity = 0.5; device.parameters.attack.value = 0.002; device.parameters.release.value = 0.03;
    const cc = { ...entityBase('cc'), tick: 0, channel: 0, controller: 64, value: 1 }; clip.controls[cc.id] = cc; clip.controlOrder.push(cc.id);
    const another = { ...note, ...entityBase('note'), pitch: 84, startTick: 10 }; clip.notes[another.id] = another; clip.noteOrder.push(another.id);
    for (const [parameterId, value] of [['gain', -12], ['attack', 0.003], ['release', 0.06]] as const) { const point = { ...entityBase('point'), tick: 480, value: (value - device.parameters[parameterId].min) / (device.parameters[parameterId].max - device.parameters[parameterId].min), curve: 'hold' as const }; const lane: AutomationLane = { ...entityBase('lane'), trackId: device.trackId, target: { kind: 'device', deviceId: device.id, parameterId }, visible: true, armed: false, points: { [point.id]: point }, pointOrder: [point.id] }; project.automationLanes[lane.id] = lane; }
    const expected = [new Float32Array(48000), new Float32Array(48000)];
    for (const [hit, source, rootNote] of [[note, 1, 24], [another, 2, 84]] as const) { const p = independent(project, device, sources[source].asset.id, rootNote), c = p.clips[clip.id] as MidiClip; c.notes = { [hit.id]: structuredClone(hit) }; c.noteOrder = [hit.id]; const audio = await render(p); for (let channel = 0; channel < 2; channel++) for (let i = 0; i < audio[channel].length; i++) expected[channel][i] += audio[channel][i]; }
    const actual = await render(project); close(actual, expected); expect(await render(project, 479)).toEqual(actual.map(channel => channel.slice(ticksToSamples(project, 479))));
  });
  it('preserves the base ±48 guard for uncovered keys instead of clamping, extending or substituting a zone', async () => {
    const { project, device, note } = await fixture(); device.sampler!.rootNote = 0; note.pitch = 79; const destination = join(root, 'guard-retained.wav'); await writeFile(destination, 'retained'); await expect(renderProjectToWav({ project, destination, endTick: 1920 })).rejects.toThrow(/48 semitones/); expect(await readFile(destination, 'utf8')).toBe('retained');
  });
  it('checks unused base and zone identities and missing references without fallback or output replacement', async () => {
    const { project, device, sources } = await fixture(); const destination = join(root, 'identity-retained.wav'); await writeFile(destination, 'retained');
    for (const source of [sources[0], sources[2]]) { const hash = source.asset.sha256; source.asset.sha256 = 'b'.repeat(64); await expect(renderProjectToWav({ project, destination, endTick: 1920 })).rejects.toThrow(source.asset.name); expect(await readFile(destination, 'utf8')).toBe('retained'); source.asset.sha256 = hash; }
    device.sampler!.keyZones![0].assetId = 'missing'; await expect(renderProjectToWav({ project, destination, endTick: 1920 })).rejects.toThrow(/invalid audio media/); expect(await readFile(destination, 'utf8')).toBe('retained');
  });
  it('counts each distinct encoded asset once against the combined cap and decodes once per asset ID', async () => {
    const { project, device, sources } = await fixture(); device.sampler!.keyZones!.push({ assetId: sources[0].asset.id, rootNote: 60, lowerKey: 60, upperKey: 60 }); const spy = vi.spyOn(wavSource, 'readRenderWav'); const bank = await samplerRenderer.loadSamplerBank(project, device); expect(bank.sources.size).toBe(3); expect(spy).toHaveBeenCalledTimes(3);
    sources[2].asset.byteLength = 256 * 1024 * 1024; await expect(samplerRenderer.loadSamplerBank(project, device)).rejects.toThrow('combined 256 MiB'); expect(spy).toHaveBeenCalledTimes(3);
  });
  it('refuses configured zones through the single-source APIs without silent base rendering', async () => {
    const { project, device, clip } = await fixture(), spy = vi.spyOn(wavSource, 'readRenderWav'); await expect(samplerRenderer.loadSampler(project, device)).rejects.toThrow(/loaded sample bank/); expect(spy).not.toHaveBeenCalled(); const bank = await samplerRenderer.loadSamplerBank(project, device), data: [Float32Array, Float32Array] = [new Float32Array(48000), new Float32Array(48000)]; expect(() => samplerRenderer.renderSamplerClip(project, clip, data, device, bank.sources.get(device.sampler!.assetId)!, () => 1)).toThrow(/loaded sample bank/); expect(data.every(channel => channel.every(value => value === 0))).toBe(true);
  });
  it('keeps independent roots when two simultaneous zones share one decoded asset', async () => {
    const { project, device, clip, note, sources } = await fixture(); note.pitch = 60; note.velocity = 0.5; const other = { ...note, ...entityBase('note'), pitch: 72, velocity: 0.25 }; clip.notes[other.id] = other; clip.noteOrder.push(other.id); device.sampler!.keyZones = [{ assetId: sources[0].asset.id, rootNote: 72, lowerKey: 72, upperKey: 72 }, { assetId: sources[0].asset.id, rootNote: 60, lowerKey: 60, upperKey: 60 }]; const expected = [new Float32Array(48000), new Float32Array(48000)];
    for (const hit of [note, other]) { const p = independent(project, device, sources[0].asset.id, hit.pitch), c = p.clips[clip.id] as MidiClip; c.notes = { [hit.id]: structuredClone(hit) }; c.noteOrder = [hit.id]; const audio = await render(p); for (let channel = 0; channel < 2; channel++) for (let i = 0; i < audio[channel].length; i++) expected[channel][i] += audio[channel][i]; }
    const actual = await render(project); close(actual, expected); expect(actual[0][700]).toBeCloseTo(0.3, 7); expect((await samplerRenderer.loadSamplerBank(project, device)).sources.size).toBe(1); device.sampler!.keyZones!.reverse(); expect(await render(project)).toEqual(actual);
  });
  it('rejects unsupported controllers in a zone-configured clip with no note voices', async () => {
    const { project, clip } = await fixture(); clip.notes = {}; clip.noteOrder = []; const cc = { ...entityBase('cc'), tick: 0, controller: 1, value: 0.5, channel: 0 }; clip.controls[cc.id] = cc; clip.controlOrder.push(cc.id); await expect(render(project)).rejects.toThrow(/controller 1 is unavailable/);
  });
  it.each(['empty', 'nonfinite'] as const)('rejects an unused %s zone WAV before replacing output', async kind => {
    const { project, sources } = await fixture(), source = sources[2], bytes = encodeFloat32Wav([kind === 'empty' ? new Float32Array(0) : new Float32Array([0, NaN, 0])], 48000);
    await writeFile(source.path, bytes); source.asset.byteLength = bytes.length; source.asset.sha256 = createHash('sha256').update(bytes).digest('hex'); const destination = join(root, 'unused-' + kind + '.wav'); await writeFile(destination, 'retained'); await expect(renderProjectToWav({ project, destination, endTick: 1920 })).rejects.toThrow(/nonempty finite/); expect(await readFile(destination, 'utf8')).toBe('retained');
  });
  it('admits the formerly unsupported zone reverse flag against an independent legacy voice', async () => {
    const { project, device, note, sources } = await fixture(); note.pitch = 84; device.sampler!.keyZones![0].reverse = true;
    const before = structuredClone(project), reference = independent(project, device, sources[2].asset.id, 84); reference.devices[device.id].sampler!.reverse = true;
    const actual = await render(project); expect(actual.some(channel => channel.some(value => value !== 0))).toBe(true); expect(actual).toEqual(await render(reference)); expect(project).toEqual(before);
    for (const source of sources) expect(await readFile(source.path)).toEqual(source.bytes);
  });
  it.each(['overlap', 'fractional-key', 'range-root', 'non-audio', 'bad-base-region'] as const)('rejects %s with output and source state retained', async variant => {
    const { project, device, sources } = await fixture(); const zone = device.sampler!.keyZones![0]; if (variant === 'overlap') zone.lowerKey = 48; if (variant === 'fractional-key') zone.lowerKey = 80.5; if (variant === 'range-root') zone.rootNote = 0; if (variant === 'non-audio') sources[2].asset.kind = 'midi'; if (variant === 'bad-base-region') device.sampler!.sourceStartSample = 1024; const before = structuredClone(project), destination = join(root, 'invalid-' + variant + '.wav'); await writeFile(destination, 'retained'); await expect(renderProjectToWav({ project, destination, endTick: 1920 })).rejects.toThrow(); expect(await readFile(destination, 'utf8')).toBe('retained'); expect(project).toEqual(before);
  });
  it('retains every binding and unused media through Save/Pack/Unpack and complete DAWproject cloned omissions', async () => {
    const { project, device, sources } = await fixture(), before = structuredClone(project), audio = await render(project); const saved = await saveProjectFolder(project, join(root, 'saved'), { appVersion: 'test', resolveAssetSource: async asset => asset.externalPath }), loaded = await readProjectFolder(saved.projectPath); expect(saved.warnings).toEqual([]); expect(loaded.project.devices[device.id].sampler).toEqual(device.sampler); expect(await render(loaded.project)).toEqual(audio); expect((await samplerRenderer.loadSamplerBank(loaded.project, loaded.project.devices[device.id])).sources.size).toBe(3);
    const pack = await packProjectFolder(saved.projectPath, join(root, 'zones.aimusepack')), unpacked = await unpackProjectPack(pack, join(root, 'unpacked')), restored = await readProjectFolder(unpacked); expect(restored.project.devices[device.id].sampler).toEqual(device.sampler); expect(await render(restored.project)).toEqual(audio);
    for (const source of sources) expect(await readFile(join(unpacked, restored.project.assets[source.asset.id].relativePath!))).toEqual(source.bytes);
    const report = dawProjectXml(project), complete = report.omissions.find(item => item.kind === 'device' && item.sourceId === device.id)!; expect(complete.data).toEqual(device); expect(report.omissions.find(item => item.kind === 'sampler-instrument')!.data).toMatchObject({ sampler: device.sampler }); (complete.data as Device).sampler!.keyZones![0].rootNote = 90; expect(project).toEqual(before);
  });
});
