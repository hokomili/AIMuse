import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProject, createTrack, entityBase, type AudioClip, type Send } from '@aimuse/core';
import { renderProjectToWav } from '../../src/main/project-renderer';
import { decodeWav, encodeFloat32Wav } from '../../src/main/wav';

describe('shared-render pre/post-fader sends', () => {
  let root: string; let sequence = 0;
  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'aimuse-send-render-')); });
  afterEach(async () => { await rm(root, { recursive: true, force: true }); });
  async function fixture() {
    const project = createProject('song'); const source = project.tracks[project.trackOrder[0]]; source.kind = 'audio';
    source.gainDb = 0; source.pan = 0;
    const bus = createTrack('aux', 'Return', '#abcdef'); bus.gainDb = 0; bus.pan = 0; project.tracks[bus.id] = bus; project.trackOrder.push(bus.id);
    const path = join(root, 'source.wav'); const bytes = encodeFloat32Wav([new Float32Array(48000).fill(0.125), new Float32Array(48000).fill(0.25)], 48000); await writeFile(path, bytes);
    const asset = { ...entityBase('asset'), kind: 'audio' as const, name: 'Source', mimeType: 'audio/wav', sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length, storage: 'linked' as const, externalPath: path };
    project.assets[asset.id] = asset;
    const clip: AudioClip = { ...entityBase('clip'), kind: 'audio', name: 'Source', trackId: source.id, assetId: asset.id, startTick: 0, durationTicks: 1920, color: '#fff', muted: false, gainDb: 0, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, sourceStartSample: 0, sourceDurationSamples: 48000, transposeSemitones: 0, stretchMode: 'repitch', reverse: false, warpMarkers: [] };
    project.clips[clip.id] = clip; source.clipIds.push(clip.id);
    const send: Send = { ...entityBase('send'), sourceTrackId: source.id, destinationTrackId: bus.id, gainDb: -6, preFader: false, enabled: true };
    project.sends[send.id] = send;
    const render = async (trackId?: string, stem = false) => {
      const destination = join(root, `render-${sequence++}.wav`);
      await renderProjectToWav({ project, destination, endTick: 1920, trackIds: trackId ? [trackId] : undefined, stem });
      return decodeWav(await readFile(destination));
    };
    return { project, source, bus, send, clip, render };
  }
  it.each([false, true])('uses the correct tap with preFader=%s and keeps source/return stem boundaries', async pre => {
    const { project, source, bus, send, render } = await fixture(); send.preFader = pre;
    const gain = 10 ** (-6 / 20); source.gainDb = -6; source.pan = 1; bus.gainDb = -6;
    const utility = { ...entityBase('device'), trackId: source.id, format: 'builtin' as const, builtinKind: 'utility' as const, name: 'Source utility', bypassed: false, degraded: false, latencySamples: 0, parameters: { gain: { id: 'gain', name: 'Gain', value: -6, defaultValue: 0, min: -48, max: 24, automatable: true } } };
    project.devices[utility.id] = utility; source.deviceIds.push(utility.id);
    const full = await render(); const sourceStem = await render(source.id, true); const returnStem = await render(bus.id, true);
    expect(sourceStem.data[0][24000]).toBeCloseTo(0, 7);
    expect(sourceStem.data[1][24000]).toBeCloseTo(0.25 * gain ** 2, 7);
    expect(returnStem.data[0][24000]).toBeCloseTo(pre ? 0.125 * gain ** 3 : 0, 7);
    expect(returnStem.data[1][24000]).toBeCloseTo(0.25 * gain ** (pre ? 3 : 4), 7);
    for (let channel = 0; channel < 2; channel++) expect(full.data[channel][24000]).toBeCloseTo(sourceStem.data[channel][24000] + returnStem.data[channel][24000], 7);
  });
  it('applies source automation to post-fader sends while pre-fader taps retain their level', async () => {
    const { project, source, bus, send, render } = await fixture(); send.gainDb = 0;
    const points = [0, 1920].map((tick, index) => ({ ...entityBase('point'), tick, value: (60 - index * 12) / 72, curve: 'linear' as const }));
    const lane = { ...entityBase('lane'), trackId: source.id, target: { kind: 'track' as const, parameter: 'gainDb' as const }, points: Object.fromEntries(points.map(point => [point.id, point])), pointOrder: points.map(point => point.id), armed: false, visible: false };
    project.automationLanes[lane.id] = lane; source.automationLaneIds.push(lane.id);
    const post = await render(bus.id, true); expect(post.data[0][24000]).toBeCloseTo(0.125 * 10 ** (-6 / 20), 6);
    send.preFader = true; const pre = await render(bus.id, true); expect(pre.data[0][24000]).toBeCloseTo(0.125, 7);
  });
  it('honors send enable and source/return mute without dropping the dry route', async () => {
    const { source, bus, send, render } = await fixture();
    send.enabled = false; expect((await render()).data[0][24000]).toBeCloseTo(0.125, 7);
    send.enabled = true; bus.mute = true; expect((await render()).data[0][24000]).toBeCloseTo(0.125, 7);
    bus.mute = false; send.preFader = true; source.mute = true; expect((await render()).data[0].every(sample => sample === 0)).toBe(true);
  });
  it('admits solo/selected source clips through send paths and retains their complete dry/wet signal', async () => {
    const { project, source, bus, clip, render } = await fixture();
    const expected = await render();
    const unrelated = createTrack('audio', 'Unrelated', '#fff'); const otherClip = { ...clip, ...entityBase('clip'), trackId: unrelated.id };
    project.tracks[unrelated.id] = unrelated; project.trackOrder.push(unrelated.id); project.clips[otherClip.id] = otherClip; unrelated.clipIds.push(otherClip.id);
    bus.solo = true; expect((await render()).data).toEqual(expected.data);
    bus.solo = false; expect((await render(source.id)).data).toEqual(expected.data);
    expect((await render(bus.id)).data).toEqual(expected.data);
  });
  it('combines duplicate output/send paths once per edge and rejects enabled feedback before writing', async () => {
    const { project, source, bus, send, render } = await fixture(); source.routing.outputTrackId = bus.id; send.gainDb = 0;
    expect((await render()).data[0][24000]).toBeCloseTo(0.25, 7);
    const second = createTrack('aux', 'Second return', '#fff'); project.tracks[second.id] = second; project.trackOrder.push(second.id);
    bus.routing.outputTrackId = second.id;
    const feedback = { ...entityBase('send'), sourceTrackId: second.id, destinationTrackId: bus.id, gainDb: -120, enabled: true, preFader: true }; project.sends[feedback.id] = feedback;
    const destination = join(root, 'feedback.wav');
    await expect(renderProjectToWav({ project, destination, endTick: 1920 })).rejects.toThrow('Cyclic output/send routing');
    await expect(access(destination)).rejects.toThrow();
    feedback.enabled = false; expect((await render()).data[0][24000]).toBeCloseTo(0.25, 7);
  });
  it('rejects unsupported send endpoints while allowing disabled descriptors', async () => {
    const { source, send, render } = await fixture(); send.destinationTrackId = source.id;
    await expect(render()).rejects.toThrow('aux destination');
    send.enabled = false; expect((await render()).data[0][24000]).toBeCloseTo(0.125, 7);
  });
});
