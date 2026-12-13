import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyHistoryPatches, applyProjectTransaction, createId, createProject, entityBase, HUMAN_ACTOR, nowIso, ticksToSamples, validateTransaction, type AudioClip, type MidiClip, type ProjectOperation } from '@aimuse/core';
import { renderProjectToWav } from '../../src/main/project-renderer';
import { decodeWav, encodeFloat32Wav } from '../../src/main/wav';
import { audioClipEdit, audioSourceChange, captureAudioEdit } from '../../src/renderer/audio-clip-edits';

describe('audio cut continuity', () => {
  let root: string; let sequence = 0;
  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'aimuse-audio-cut-')); });
  afterEach(async () => { await rm(root, { recursive: true, force: true }); });
  async function fixture(sampleRate = 48000, reverse = false, pitch = 0, ramp = false) {
    const project = createProject('song'); const track = project.tracks[project.trackOrder[0]]; track.kind = 'audio';
    if (ramp) {
      project.tempoEvents[project.tempoOrder[0]].curve = 'linear';
      const event = { ...entityBase('tempo'), tick: 1920, bpm: 240, curve: 'step' as const };
      project.tempoEvents[event.id] = event; project.tempoOrder.push(event.id);
    }
    const samples = Float32Array.from({ length: sampleRate * 2 }, (_, i) => 0.1 + 0.3 * i / sampleRate);
    const path = join(root, 'source.wav'); const bytes = encodeFloat32Wav([samples], sampleRate); await writeFile(path, bytes);
    const asset = { ...entityBase('asset'), kind: 'audio' as const, name: 'Source.wav', mimeType: 'audio/wav', sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length, storage: 'linked' as const, externalPath: path, sampleRate, channels: 1, durationSamples: samples.length };
    project.assets[asset.id] = asset;
    const clip: AudioClip = { ...entityBase('clip'), kind: 'audio', name: 'Cut source', trackId: track.id, color: track.color, startTick: 120, durationTicks: 1920, muted: false, gainDb: 0, fadeIn: { durationTicks: 120, curve: 'linear' }, fadeOut: { durationTicks: 120, curve: 'equal-power' }, loopEnabled: false, assetId: asset.id, sourceStartSample: 0, sourceDurationSamples: samples.length, transposeSemitones: pitch, stretchMode: 'repitch', reverse, warpMarkers: [] };
    project.clips[clip.id] = clip; track.clipIds = [clip.id];
    return { project, clip, asset };
  }
  const edit = (projectId: string, operations: ProjectOperation[]) => ({ id: createId('tx'), clientOperationId: createId('op'), projectId, actor: HUMAN_ACTOR, label: 'Cut audio', createdAt: nowIso(), operations, checkpointPolicy: 'none' as const });
  async function pcm(project: ReturnType<typeof createProject>) {
    const destination = join(root, `${sequence++}.wav`); await renderProjectToWav({ project, destination, endTick: 2160 });
    return decodeWav(await readFile(destination)).data[0];
  }
  it.each([[48000, false], [44100, true]] as const)('renders selected source frames equivalently to cropped reference bytes at %i Hz, reverse=%s', async (rate, reverse) => {
    const { project, clip, asset } = await fixture(rate, reverse);
    clip.fadeIn.durationTicks = 0; clip.fadeOut.durationTicks = 0;
    const originalBytes = await readFile(asset.externalPath); const original = await pcm(project);
    const base = captureAudioEdit(project, clip);
    const changes = { ...audioSourceChange(base, 'start', 12000), sourceDurationSamples: 12000 };
    const result = applyProjectTransaction(project, validateTransaction(audioClipEdit(project, base, 'Select source', changes)));
    const selected = await pcm(result.project);
    const croppedBytes = encodeFloat32Wav([decodeWav(originalBytes).data[0].slice(12000, 24000)], rate);
    const croppedPath = join(root, 'cropped-reference.wav'); await writeFile(croppedPath, croppedBytes);
    const reference = structuredClone(result.project);
    Object.assign(reference.assets[asset.id], { externalPath: croppedPath, sha256: createHash('sha256').update(croppedBytes).digest('hex'), byteLength: croppedBytes.length, durationSamples: 12000 });
    Object.assign(reference.clips[clip.id], { sourceStartSample: 0, sourceDurationSamples: 12000 });
    expect(selected).toEqual(await pcm(reference));
    expect(await readFile(asset.externalPath)).toEqual(originalBytes);
    const undone = applyHistoryPatches(result.project, result.inversePatches, HUMAN_ACTOR, 'Undo source selection', 'undo');
    expect(await pcm(undone)).toEqual(original);
  });
  it.each([
    [48000, false, 0, false], [48000, true, 0, false],
    [44100, false, 7, false], [44100, true, -5, false],
    [48000, false, 0, true], [48000, true, 0, true],
    [44100, false, 7, true], [44100, true, -5, true],
  ] as const)('preserves PCM through a cut at %i Hz, reverse=%s, pitch=%i, ramp=%s', async (rate, reverse, pitch, ramp) => {
    const { project, clip } = await fixture(rate, reverse, pitch, ramp); const original = await pcm(project);
    const tick = 888; const rightClip = { ...clip, ...entityBase('clip'), name: 'Right' };
    const tx = validateTransaction(edit(project.id, [{ kind: 'clip.split', clipId: clip.id, tick, rightClip, preserveSource: true, expectedRevision: clip.revision }]));
    const result = applyProjectTransaction(project, tx); const split = await pcm(result.project); const boundary = ticksToSamples(project, tick);
    expect(split.length).toBe(original.length);
    let maximumError = 0;
    for (let i = 0; i < original.length; i++) if (Math.abs(i - boundary) > 64) maximumError = Math.max(maximumError, Math.abs(split[i] - original[i]));
    expect(maximumError).toBeLessThan(0.00002);
    const undone = applyHistoryPatches(result.project, result.inversePatches, HUMAN_ACTOR, 'Undo cut', 'undo');
    expect(await pcm(undone)).toEqual(original);
  });

  it.each([false, true])('trims the end without changing source position or repitch, reverse=%s', async reverse => {
    const { project, clip } = await fixture(44100, reverse, 7, true); clip.fadeIn.durationTicks = 0; clip.fadeOut.durationTicks = 0;
    const original = await pcm(project);
    const result = applyProjectTransaction(project, edit(project.id, [{ kind: 'clip.trim', clipId: clip.id, startTick: clip.startTick, durationTicks: 960, expectedRevision: clip.revision }]));
    const trimmed = await pcm(result.project); const end = ticksToSamples(project, clip.startTick + 960);
    expect(trimmed.slice(0, end)).toEqual(original.slice(0, end));
    expect(trimmed.slice(end).every(value => value === 0)).toBe(true);
    expect(result.project.clips[clip.id]).toMatchObject({ sourceStartSample: clip.sourceStartSample, sourceDurationSamples: clip.sourceDurationSamples, transposeSemitones: 7 });
  });

  it.each(['loop', 'warp', 'stretch', 'fade', 'rate', 'outside-source', 'wrong-flag'])('rejects unsupported %s source splitting atomically', async mode => {
    const { project, clip, asset } = await fixture();
    if (mode === 'loop') { clip.loopEnabled = true; clip.loopLengthTicks = 960; }
    if (mode === 'warp') clip.warpMarkers.push({ ...entityBase('warp'), sourceSample: 100, projectTick: 100 });
    if (mode === 'stretch') clip.stretchMode = 'stretch';
    if (mode === 'fade') clip.fadeIn.durationTicks = clip.durationTicks;
    if (mode === 'rate') delete project.assets[asset.id].sampleRate;
    if (mode === 'outside-source') clip.sourceDurationSamples = 1;
    const before = structuredClone(project);
    const rightClip = { ...clip, ...entityBase('clip') };
    const operation = { kind: 'clip.split', clipId: clip.id, tick: 888, rightClip, preserveSource: mode === 'wrong-flag' ? 'yes' : true } as ProjectOperation;
    expect(() => applyProjectTransaction(project, edit(project.id, [operation]))).toThrow(/split|Split/);
    expect(project).toEqual(before);
    if (mode === 'wrong-flag') expect(() => validateTransaction(edit(project.id, [operation]))).toThrow();
  });

  it('keeps historical explicit-source split behavior when the new flag is omitted', async () => {
    const { project, clip } = await fixture();
    const rightClip = { ...clip, ...entityBase('clip'), sourceStartSample: 100, sourceDurationSamples: 200 };
    const result = applyProjectTransaction(project, edit(project.id, [{ kind: 'clip.split', clipId: clip.id, tick: 888, rightClip }]));
    expect(result.project.clips[rightClip.id]).toMatchObject({ sourceStartSample: 100, sourceDurationSamples: 200 });
    expect(result.project.clips[clip.id]).toMatchObject({ sourceStartSample: 0, sourceDurationSamples: clip.sourceDurationSamples });
  });

  it('renders a held MIDI tail with the carried expression and bend after splitting', async () => {
    const project = createProject('song'); const track = project.tracks[project.trackOrder[0]];
    const note = { ...entityBase('note'), startTick: 0, durationTicks: 1920, pitch: 69, velocity: 0.8, releaseVelocity: 0.5, channel: 2, probability: 1 };
    const cc = { ...entityBase('cc'), tick: 0, controller: 11, value: 0.25, channel: 2 };
    const bend = { ...entityBase('bend'), tick: 0, value: 1, channel: 2 };
    const clip: MidiClip = { ...entityBase('clip'), kind: 'midi', name: 'Held guide voice', trackId: track.id, color: track.color, startTick: 0, durationTicks: 1920, muted: false, gainDb: 0, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, notes: { [note.id]: note }, noteOrder: [note.id], controls: { [cc.id]: cc }, controlOrder: [cc.id], pitchBends: { [bend.id]: bend }, pitchBendOrder: [bend.id] };
    project.clips[clip.id] = clip; track.clipIds.push(clip.id);
    const rightClip = { ...clip, ...entityBase('clip') };
    const after = applyProjectTransaction(project, edit(project.id, [{ kind: 'clip.split', clipId: clip.id, tick: 960, rightClip, preserveMidiState: true }])).project;
    const data = (await pcm(after)).slice(30000, 42000);
    const rms = Math.sqrt(data.reduce((sum, value) => sum + value * value, 0) / data.length);
    let crossings = 0; for (let i = 1; i < data.length; i++) if (data[i - 1] <= 0 && data[i] > 0) crossings++;
    expect(rms).toBeCloseTo(0.12 * 0.8 * 0.25 / Math.sqrt(2), 3);
    expect(crossings / (data.length / 48000)).toBeGreaterThan(490);
    expect(crossings / (data.length / 48000)).toBeLessThan(498);
  });
});
