import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyHistoryPatches, applyProjectTransaction, createProject, entityBase, HUMAN_ACTOR, type AIMuseProject, type AudioClip, type ProjectOperation } from '@aimuse/core';
import { clipLoopChanges, makeMidiClip, makeNote, transaction } from '../../src/renderer/editor-helpers';
import { renderProjectToWav } from '../../src/main/project-renderer';
import { decodeWav, encodeFloat32Wav } from '../../src/main/wav';

describe('clip loop authoring', () => {
  let root: string; let sequence = 0;
  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'aimuse-clip-loop-')); });
  afterEach(async () => { await rm(root, { recursive: true, force: true }); });
  const apply = (project: AIMuseProject, operations: ProjectOperation[]) => applyProjectTransaction(project, transaction(project, 'Author loop', operations));
  async function fixture(kind: 'midi' | 'audio') {
    const project = createProject('song', 'Clip loop authoring'); const track = project.tracks[project.trackOrder[0]];
    const midi = makeMidiClip(track.id, 0); midi.durationTicks = 960;
    const note = makeNote(0, 69, 240); midi.notes[note.id] = note; midi.noteOrder.push(note.id);
    if (kind === 'midi') return { project: apply(project, [{ kind: 'clip.add', clip: midi }]).project, id: midi.id };
    track.kind = 'audio';
    const sampleRate = 48000; const path = join(root, 'source.wav');
    const source = Float32Array.from({ length: sampleRate }, (_, index) => 0.4 * Math.sin(2 * Math.PI * 220 * index / sampleRate));
    const bytes = encodeFloat32Wav([source], sampleRate); await writeFile(path, bytes);
    const asset = { ...entityBase('asset'), kind: 'audio' as const, name: 'Source.wav', mimeType: 'audio/wav', sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length, storage: 'linked' as const, externalPath: path, sampleRate, channels: 1, durationSamples: source.length };
    project.assets[asset.id] = asset;
    const clip: AudioClip = { ...entityBase('clip'), kind: 'audio', name: 'Source region', trackId: track.id, color: track.color, startTick: 0, durationTicks: 960, muted: false, gainDb: 0, fadeIn: midi.fadeIn, fadeOut: midi.fadeOut, loopEnabled: false, assetId: asset.id, sourceStartSample: 12000, sourceDurationSamples: 24000, transposeSemitones: 0, stretchMode: 'repitch', reverse: true, warpMarkers: [] };
    return { project: apply(project, [{ kind: 'clip.add', clip }]).project, id: clip.id };
  }
  async function render(project: AIMuseProject, endTick: number) {
    const destination = join(root, `${sequence++}.wav`);
    await renderProjectToWav({ project, destination, endTick });
    return decodeWav(await readFile(destination)).data[0];
  }
  for (const kind of ['midi', 'audio'] as const) {
    it(`initializes a playable ${kind} cycle and repeats through an independently extended clip`, async () => {
      const { project, id } = await fixture(kind); const original = project.clips[id];
      const legacy = apply(project, [{ kind: 'clip.update', clipId: id, changes: { loopEnabled: true } }]).project;
      await expect(render(legacy, 960)).rejects.toThrow('enabled clip looping requires loopLengthTicks');
      const enabled = apply(legacy, [{ kind: 'clip.update', clipId: id, changes: clipLoopChanges(legacy.clips[id], true), expectedRevision: legacy.clips[id].revision }]).project;
      expect(enabled.clips[id]).toMatchObject({ loopEnabled: true, loopLengthTicks: 960, durationTicks: 960 });
      const extended = apply(enabled, [{ kind: 'clip.trim', clipId: id, startTick: 0, durationTicks: 2400 }]).project;
      expect(extended.clips[id].loopLengthTicks).toBe(960);
      const pcm = await render(extended, 2880); const cycle = 24000;
      expect(pcm.some(value => Math.abs(value) > 0.01)).toBe(true);
      expect(pcm.subarray(0, cycle).every((value, index) => value === pcm[index + cycle])).toBe(true);
      expect(pcm.subarray(0, cycle / 2).every((value, index) => value === pcm[index + cycle * 2])).toBe(true);
      expect(pcm.subarray(cycle * 2.5).every(value => value === 0)).toBe(true);
      if (original.kind === 'midi') expect(extended.clips[id]).toMatchObject({ notes: original.notes, noteOrder: original.noteOrder });
      else expect(extended.clips[id]).toMatchObject({ assetId: original.assetId, sourceStartSample: original.sourceStartSample, sourceDurationSamples: original.sourceDurationSamples, reverse: original.reverse, transposeSemitones: original.transposeSemitones });
    });

    it(`retains a custom ${kind} period across toggles with revision guards and undo`, async () => {
      const { project, id } = await fixture(kind);
      const enabled = apply(project, [{ kind: 'clip.update', clipId: id, changes: clipLoopChanges(project.clips[id], true) }]);
      const custom = apply(enabled.project, [{ kind: 'clip.update', clipId: id, changes: { loopLengthTicks: 480 }, expectedRevision: enabled.project.clips[id].revision }]);
      const disabled = apply(custom.project, [{ kind: 'clip.update', clipId: id, changes: clipLoopChanges(custom.project.clips[id], false) }]);
      expect(disabled.project.clips[id]).toMatchObject({ loopEnabled: false, loopLengthTicks: 480, durationTicks: 960 });
      const restored = apply(disabled.project, [{ kind: 'clip.update', clipId: id, changes: clipLoopChanges(disabled.project.clips[id], true) }]);
      expect(await render(restored.project, 960)).toEqual(await render(custom.project, 960));
      expect(() => apply(restored.project, [{ kind: 'clip.update', clipId: id, changes: { loopLengthTicks: 240 }, expectedRevision: custom.project.clips[id].revision }])).toThrow();
      const undone = applyHistoryPatches(restored.project, restored.inversePatches, HUMAN_ACTOR, 'Undo loop toggle', 'undo', restored.patches);
      expect(undone.clips[id]).toMatchObject({ loopEnabled: false, loopLengthTicks: 480 });
      const redone = applyHistoryPatches(undone, restored.patches, HUMAN_ACTOR, 'Redo loop toggle', 'redo', restored.inversePatches);
      expect(redone.clips[id]).toMatchObject({ loopEnabled: true, loopLengthTicks: 480 });
      for (const loopLengthTicks of [0, 0.5, Number.MAX_SAFE_INTEGER + 1]) expect(() => apply(redone, [{ kind: 'clip.update', clipId: id, changes: { loopLengthTicks } }])).toThrow();
      expect(redone.clips[id].loopLengthTicks).toBe(480);
    });
  }
});
