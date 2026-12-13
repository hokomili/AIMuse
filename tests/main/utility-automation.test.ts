import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProject, createTrack, entityBase, ticksToSamples, type AIMuseProject, type AudioClip, type AutomationLane, type AutomationPoint, type Device, type Track } from '@aimuse/core';
import { renderAutomation } from '../../src/main/render-automation';
import { processDevice, type Stereo } from '../../src/main/render-dsp';
import { renderProjectToWav, type ProjectRenderRequest } from '../../src/main/project-renderer';
import { decodeWav, encodeFloat32Wav } from '../../src/main/wav';
import { normalizeLoudness } from '../../src/main/loudness-normalization';
import { packProjectFolder, readProjectFolder, saveProjectFolder, unpackProjectPack } from '../../src/main/persistence';

function utility(project: AIMuseProject, track: Track): Device {
  const device: Device = { ...entityBase('device'), trackId: track.id, name: 'Utility', format: 'builtin', builtinKind: 'utility', bypassed: false, degraded: false, latencySamples: 0, parameters: {
    gain: { id: 'gain', name: 'Gain', value: 0, defaultValue: 0, min: -48, max: 24, unit: 'dB', automatable: true },
    width: { id: 'width', name: 'Width', value: 1, defaultValue: 1, min: 0, max: 2, automatable: true },
  } };
  project.devices[device.id] = device; track.deviceIds.push(device.id); return device;
}
function fixture(rate: 44100 | 48000 | 96000 = 48000) {
  const project = createProject('song', 'Utility automation'); project.settings.sampleRate = rate;
  const track = project.tracks[project.trackOrder[0]]; const master = Object.values(project.tracks).find(value => value.kind === 'master')!;
  return { project, track, master, device: utility(project, track) };
}
function lane(project: AIMuseProject, device: Device, parameterId: string, values: Array<[number, number, AutomationPoint['curve']?, number?]>): AutomationLane {
  const points = values.map(([tick, value, curve = 'linear', tension]) => ({ ...entityBase('point'), tick, value, curve, tension }));
  const result: AutomationLane = { ...entityBase('lane'), trackId: device.trackId, target: { kind: 'device', deviceId: device.id, parameterId }, points: Object.fromEntries(points.map(point => [point.id, point])), pointOrder: points.map(point => point.id), armed: false, visible: false };
  project.automationLanes[result.id] = result; project.tracks[device.trackId].automationLaneIds.push(result.id); return result;
}
const gainValue = (db: number) => (db + 48) / 72;
function process(project: AIMuseProject, track: Track, device: Device, frames: number, startSample = 0, left = 1, right = 0): Stereo {
  const data: Stereo = [new Float32Array(frames).fill(left), new Float32Array(frames).fill(right)];
  const context = renderAutomation(project, track).devices.get(device.id);
  processDevice(data, device, project.settings.sampleRate, context && { ...context, startSample }); return data;
}

describe('Utility parameter automation', () => {
  let root: string; let sequence = 0;
  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'aimuse-utility-automation-')); });
  afterEach(async () => { await rm(root, { recursive: true, force: true }); });
  async function source(project: AIMuseProject, track: Track) {
    track.kind = 'audio'; const rate = project.settings.sampleRate;
    const channels = [Float32Array.from({ length: rate * 4 }, (_, i) => 0.2 * Math.sin(2 * Math.PI * 440 * i / rate)), Float32Array.from({ length: rate * 4 }, (_, i) => 0.1 * Math.cos(2 * Math.PI * 220 * i / rate))];
    const bytes = encodeFloat32Wav(channels, rate); const path = join(root, `source-${sequence++}.wav`); await writeFile(path, bytes);
    const asset = { ...entityBase('asset'), kind: 'audio' as const, name: 'Stereo source.wav', mimeType: 'audio/wav', sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length, storage: 'linked' as const, externalPath: path, sampleRate: rate, channels: 2, durationSamples: channels[0].length };
    project.assets[asset.id] = asset;
    const clip: AudioClip = { ...entityBase('clip'), name: 'Stereo signal', kind: 'audio', trackId: track.id, color: track.color, startTick: 0, durationTicks: 3840, muted: false, gainDb: 0, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, assetId: asset.id, sourceStartSample: 0, sourceDurationSamples: channels[0].length, transposeSemitones: 0, stretchMode: 'repitch', reverse: false, warpMarkers: [] };
    project.clips[clip.id] = clip; track.clipIds.push(clip.id);
  }
  async function render(project: AIMuseProject, options: Partial<ProjectRenderRequest> = {}) {
    const destination = join(root, `render-${sequence++}.wav`); const result = await renderProjectToWav({ project, destination, endTick: 3840, ...options });
    return { result, pcm: decodeWav(await readFile(destination)) };
  }

  it('uses static controls before the first point, hold boundaries and explicit equal-tick precedence', () => {
    const { project, track, device } = fixture(); device.parameters.gain.value = -3; device.parameters.width.value = 0.5;
    lane(project, device, 'gain', [[480, gainValue(-6), 'hold'], [960, gainValue(-18)], [960, gainValue(-12)], [1440, gainValue(0)]]);
    lane(project, device, 'width', [[480, 0, 'hold'], [960, 0.5], [1440, 1]]);
    const pcm = process(project, track, device, 48001);
    for (const [frame, db, width] of [[0, -3, 0.5], [11999, -3, 0.5], [12000, -6, 0], [23999, -6, 0], [24000, -12, 1], [30000, -6, 1.5], [36000, 0, 2], [48000, 0, 2]]) {
      expect(pcm[0][frame]).toBeCloseTo((0.5 + 0.5 * width) * 10 ** (db / 20), 6);
      expect(pcm[1][frame]).toBeCloseTo((0.5 - 0.5 * width) * 10 ** (db / 20), 6);
    }
  });

  it.each([-1, 1])('evaluates bounded Bezier gain/width at tension %i without replacing stereo with mono', tension => {
    const { project, track, device } = fixture(); lane(project, device, 'gain', [[0, 0, 'bezier', tension], [1920, 1]]); lane(project, device, 'width', [[0, 0, 'bezier', tension], [1920, 1]]);
    const pcm = process(project, track, device, 48001, 0, 1, -1); const amount = tension === 1 ? 0.75 : 0.25;
    expect(pcm[0][24000]).toBeCloseTo(amount * 2 * 10 ** ((-48 + 72 * amount) / 20), 6);
    expect(pcm[1][24000]).toBe(-pcm[0][24000]); expect(pcm.flatMap(channel => [channel[0], channel[48000]])).toEqual([0, expect.closeTo(2 * 10 ** (24 / 20), 5), 0, expect.closeTo(-2 * 10 ** (24 / 20), 5)]);
  });

  it.each([44100, 48000, 96000] as const)('follows tempo ramps/steps at %i Hz and reproduces exact range offsets', rate => {
    const { project, track, device } = fixture(rate); project.tempoEvents[project.tempoOrder[0]].curve = 'linear';
    const tempo = { ...entityBase('tempo'), tick: 960, bpm: 60, curve: 'step' as const }; project.tempoEvents[tempo.id] = tempo; project.tempoOrder.push(tempo.id);
    lane(project, device, 'gain', [[0, gainValue(-24)], [1920, gainValue(0)]]); lane(project, device, 'width', [[0, 0], [1920, 1]]);
    const frames = ticksToSamples(project, 2400); const pcm = process(project, track, device, frames);
    for (const tick of [480, 960, 1440, 1920]) { const frame = ticksToSamples(project, tick); const amount = tick / 1920; expect(pcm[0][frame]).toBeCloseTo((0.5 + amount) * 10 ** ((-24 + 24 * amount) / 20), 4); }
    const offset = ticksToSamples(project, 1200); const partial = process(project, track, device, frames - offset, offset);
    expect(partial).toEqual(pcm.map(channel => channel.slice(offset)));
  });

  it('maps declared narrower parameter ranges without clamping or rewriting stored values', () => {
    const { project, track, device } = fixture(); device.parameters.gain.min = -12; device.parameters.gain.max = 0;
    const volume = lane(project, device, 'gain', [[0, 0], [960, 1]]); const before = structuredClone(project);
    const pcm = process(project, track, device, 24001); expect(pcm[0][0]).toBeCloseTo(10 ** (-12 / 20), 6); expect(pcm[0][12000]).toBeCloseTo(10 ** (-6 / 20), 6); expect(pcm[0][24000]).toBe(1); expect(project).toEqual(before);
    device.parameters.gain.min = 0; expect(process(project, track, device, 10)[0]).toEqual(new Float32Array(10).fill(1)); expect(volume.points[volume.pointOrder[0]].value).toBe(0);
  });

  it('preserves exact static PCM with lane/device bypass and restores deterministic automated audio', async () => {
    const { project, track, device } = fixture(); await source(project, track); const baseline = await render(project);
    device.bypassed = true; const dry = await render(project); device.bypassed = false;
    const gain = lane(project, device, 'gain', [[0, gainValue(-24)], [3840, gainValue(0)]]); const width = lane(project, device, 'width', [[0, 1], [3840, 0]]);
    const active = await render(project); expect(active.pcm.data).not.toEqual(baseline.pcm.data); expect((await render(project)).pcm.data).toEqual(active.pcm.data);
    gain.bypassed = true; width.bypassed = true; expect((await render(project)).pcm.data).toEqual(baseline.pcm.data);
    gain.bypassed = false; width.bypassed = false; device.bypassed = true; expect((await render(project)).pcm.data).toEqual(dry.pcm.data);
    device.bypassed = false; expect((await render(project)).pcm.data).toEqual(active.pcm.data);
    const range = await render(project, { startTick: 960 }); expect(range.pcm.data).toEqual(active.pcm.data.map(channel => channel.slice(24000)));
  });

  it('applies automated gain at its insert position before later nonlinear processing', async () => {
    const { project, track, device } = fixture(); await source(project, track); const baseline = await render(project);
    lane(project, device, 'gain', [[0, gainValue(24), 'hold']]); const saturator: Device = { ...entityBase('device'), trackId: track.id, name: 'Saturator', format: 'builtin', builtinKind: 'saturator', bypassed: false, degraded: false, latencySamples: 0, parameters: { drive: { id: 'drive', name: 'Drive', value: 0, defaultValue: 0, min: 0, max: 36, automatable: true }, mix: { id: 'mix', name: 'Mix', value: 1, defaultValue: 1, min: 0, max: 1, automatable: true } } };
    project.devices[saturator.id] = saturator; track.deviceIds.push(saturator.id); const gainThenClip = await render(project);
    track.deviceIds.reverse(); const clipThenGain = await render(project);
    for (const i of [701, 1709, 45011]) for (const channel of [0, 1]) {
      expect(gainThenClip.pcm.data[channel][i]).toBeCloseTo(Math.tanh(baseline.pcm.data[channel][i] * 10 ** (24 / 20)), 6);
      expect(clipThenGain.pcm.data[channel][i]).toBeCloseTo(Math.tanh(baseline.pcm.data[channel][i]) * 10 ** (24 / 20), 6);
    }
    expect(gainThenClip.pcm.data).not.toEqual(clipThenGain.pcm.data);
  });

  it('shares routed source/bus/master insert automation with raw stems and master normalization', async () => {
    const { project, track, master, device } = fixture(); await source(project, track); const baseline = await render(project);
    const bus = createTrack('aux', 'Utility return', '#fff'); project.tracks[bus.id] = bus; project.trackOrder.push(bus.id); track.routing.outputTrackId = bus.id;
    const busDevice = utility(project, bus); const masterDevice = utility(project, master); const second = utility(project, track);
    lane(project, device, 'gain', [[0, gainValue(-6)]]); lane(project, second, 'gain', [[0, gainValue(-3)]]); lane(project, busDevice, 'gain', [[0, gainValue(-12)]]); lane(project, masterDevice, 'gain', [[0, gainValue(-9)], [3840, gainValue(0)]]);
    const full = await render(project); const sourceStem = await render(project, { trackIds: [track.id], stem: true }); const busStem = await render(project, { trackIds: [bus.id], stem: true });
    for (const i of [701, 1709, 45011]) for (const channel of [0, 1]) {
      expect(sourceStem.pcm.data[channel][i]).toBeCloseTo(baseline.pcm.data[channel][i] * 10 ** (-9 / 20), 7);
      expect(busStem.pcm.data[channel][i]).toBeCloseTo(sourceStem.pcm.data[channel][i] * 10 ** (-12 / 20), 7);
      expect(full.pcm.data[channel][i]).toBeCloseTo(busStem.pcm.data[channel][i] * 10 ** ((-9 + 9 * i / 96000) / 20), 7);
    }
    master.gainDb = -6; const raw = await render(project, { startTick: 960, skipMasterFader: true });
    const normalized = normalizeLoudness(structuredClone(raw.pcm), -14, master, { project, startTick: 960 });
    const reference = normalizeLoudness(structuredClone(raw.pcm), -14, master);
    expect(normalized.wav).toEqual(reference.wav); expect(normalized.loudness.masterAutomation).toEqual([]);
  });

  it('rejects duplicate active lanes before output, allows independent devices and ignores bypassed/empty lanes', async () => {
    const { project, track, device } = fixture(); await source(project, track); lane(project, device, 'gain', [[0, gainValue(-6)]]); const baseline = await render(project);
    const duplicate = lane(project, device, 'gain', [[0, gainValue(-12)]]); const destination = join(root, 'preserved.wav'); await writeFile(destination, 'previous output');
    await expect(renderProjectToWav({ project, destination, endTick: 1920 })).rejects.toThrow('multiple populated lanes'); expect(await readFile(destination, 'utf8')).toBe('previous output');
    duplicate.bypassed = true; expect((await render(project)).pcm.data).toEqual(baseline.pcm.data);
    duplicate.bypassed = false; duplicate.points = {}; duplicate.pointOrder = []; expect((await render(project)).pcm.data).toEqual(baseline.pcm.data);
    const other = utility(project, track); lane(project, other, 'gain', [[0, gainValue(-6)]]); const combined = await render(project); expect(combined.pcm.data[0][701]).toBeCloseTo(baseline.pcm.data[0][701] * 10 ** (-6 / 20), 7);
  });

  it.each(['missing', 'unlisted', 'wrong-track', 'unsupported-device', 'unsupported-parameter', 'not-automatable', 'missing-descriptor', 'lower-bound', 'upper-bound', 'nan-bound', 'reversed-bounds', 'current-outside'] as const)('rejects an active %s target without silently rendering static controls', problem => {
    const { project, track, device } = fixture(); const automation = lane(project, device, 'gain', [[0, 0.5]]);
    if (problem === 'missing') delete project.devices[device.id];
    else if (problem === 'unlisted') track.deviceIds = [];
    else if (problem === 'wrong-track') device.trackId = 'another-track';
    else if (problem === 'unsupported-device') device.builtinKind = 'eq';
    else if (problem === 'unsupported-parameter') automation.target = { kind: 'device', deviceId: device.id, parameterId: 'unknown' };
    else if (problem === 'not-automatable') device.parameters.gain.automatable = false;
    else if (problem === 'missing-descriptor') delete device.parameters.gain;
    else if (problem === 'lower-bound') device.parameters.gain.min = -49;
    else if (problem === 'upper-bound') device.parameters.gain.max = 25;
    else if (problem === 'nan-bound') device.parameters.gain.min = NaN;
    else if (problem === 'reversed-bounds') device.parameters.gain.min = 25;
    else device.parameters.gain.max = -1;
    expect(() => renderAutomation(project, track)).toThrow(/automation lane/);
    automation.bypassed = true; expect(() => renderAutomation(project, track)).not.toThrow();
  });

  it('rejects malformed audible point data, but bypassed devices suspend unsupported parameter automation', () => {
    const { project, track, device } = fixture(); const automation = lane(project, device, 'gain', [[0, 0.5]]); const point = automation.points[automation.pointOrder[0]];
    for (const value of [-0.01, 1.01, NaN, Infinity]) { point.value = value; expect(() => renderAutomation(project, track)).toThrow('normalized values'); }
    point.value = 0.5; point.tension = 2; expect(() => renderAutomation(project, track)).toThrow('curve or tension'); delete point.tension;
    automation.pointOrder.push(automation.pointOrder[0]); expect(() => renderAutomation(project, track)).toThrow('point order'); automation.pointOrder.pop();
    device.builtinKind = 'eq'; expect(() => renderAutomation(project, track)).toThrow('only for Utility'); device.bypassed = true; expect(() => renderAutomation(project, track)).not.toThrow();
  });

  it('preserves device lanes, descriptor ranges and identical rendered sound through folder and Pack round trips', async () => {
    const { project, track, device } = fixture(); await source(project, track); lane(project, device, 'gain', [[0, gainValue(-18), 'bezier', 0.5], [3840, gainValue(0)]]); lane(project, device, 'width', [[0, 1], [1920, 0], [3840, 0.5]]);
    const expected = await render(project); const saved = await saveProjectFolder(project, join(root, 'Saved'), { appVersion: 'test' }); const loaded = await readProjectFolder(saved.projectPath);
    expect(loaded.project.automationLanes).toEqual(project.automationLanes); expect((await render(loaded.project)).pcm.data).toEqual(expected.pcm.data);
    const pack = await packProjectFolder(saved.projectPath, join(root, 'Saved.aimusepack')); const unpacked = await unpackProjectPack(pack, join(root, 'Reopened.aimuse')); const reopened = await readProjectFolder(unpacked);
    expect((await render(reopened.project)).pcm.data).toEqual(expected.pcm.data);
  });
});
