import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProject, entityBase, ticksToSamples, type AIMuseProject } from '@aimuse/core';
import { AudioEngineController } from '../../src/main/audio-engine';
import { renderProjectToWav, type ProjectRenderRequest } from '../../src/main/project-renderer';
import { decodeWav } from '../../src/main/wav';

const peak = (samples: Float32Array) => samples.reduce((max, value) => Math.max(max, Math.abs(value)), 0);

describe('playback-only metronome rendering', () => {
  let root: string; let sequence = 0;
  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'aimuse-metronome-')); });
  afterEach(async () => { await rm(root, { recursive: true, force: true }); });
  async function render(project: AIMuseProject, options: Partial<ProjectRenderRequest> = {}) {
    const destination = join(root, `${sequence++}.wav`); await renderProjectToWav({ project, destination, endTick: 5760, ...options }); return decodeWav(await readFile(destination));
  }
  it('renders accented denominator beats only in enabled playback and keeps ordinary output/analysis silent', async () => {
    const project = createProject('song'); const meter = project.timeSignatureEvents[project.timeSignatureOrder[0]]; meter.numerator = 6; meter.denominator = 8;
    const output = await render(project); expect(peak(output.data[0])).toBe(0);
    const preview = await render(project, { playbackMetronome: true });
    expect(preview.data[1]).toEqual(preview.data[0]); expect(preview.frames).toBe(output.frames);
    for (const sample of [0, 12000, 24000, 36000, 48000, 60000, 72000]) expect(peak(preview.data[0].slice(sample, sample + 960))).toBeGreaterThan(0.045);
    expect(peak(preview.data[0].slice(0, 960))).toBeGreaterThan(peak(preview.data[0].slice(12000, 12960)) * 1.5);
    expect(peak(preview.data[0].slice(1000, 12000))).toBe(0);
    const analysis = await renderProjectToWav({ project, destination: '', endTick: 5760, analysisOnly: true }); expect(analysis.analysis!.master.samplePeak).toBe(0);
    project.settings.metronomeEnabled = false; expect((await render(project, { playbackMetronome: true })).data).toEqual(output.data);
  });
  it('follows tempo ramps and preserves a mid-click crop exactly', async () => {
    const project = createProject('song'); const meter = project.timeSignatureEvents[project.timeSignatureOrder[0]]; meter.numerator = 6; meter.denominator = 8;
    project.tempoEvents[project.tempoOrder[0]].curve = 'linear'; const tempo = { ...entityBase('tempo'), tick: 1920, bpm: 240, curve: 'step' as const }; project.tempoEvents[tempo.id] = tempo; project.tempoOrder.push(tempo.id);
    const full = await render(project, { playbackMetronome: true, endTick: 1920 });
    for (const tick of [0, 480, 960, 1440]) {
      const expected = Math.round(48000 * Math.log1p(tick / 1920));
      expect(peak(full.data[0].slice(expected, expected + 960))).toBeGreaterThan(0.045);
      if (expected) expect(peak(full.data[0].slice(expected - 100, expected))).toBe(0);
    }
    const cropped = await render(project, { playbackMetronome: true, startTick: 10, endTick: 960 });
    expect(cropped.data[0]).toEqual(full.data[0].slice(ticksToSamples(project, 10), ticksToSamples(project, 960)));
  });
  it('rejects export/analysis combinations and keeps mono click level consistent', async () => {
    const project = createProject('song');
    for (const options of [{ analysisOnly: true }, { stem: true }, { skipMasterFader: true }, { trackIds: [project.trackOrder[0]] }]) await expect(render(project, { playbackMetronome: true, ...options })).rejects.toThrow(/cannot be combined/);
    const stereo = await render(project, { playbackMetronome: true }); project.settings.channelLayout = 'mono';
    const mono = await render(project, { playbackMetronome: true }); expect(mono.channels).toBe(1); expect(mono.data[0]).toEqual(stereo.data[0]);
  });
  it('uses the metronome versioned cache for internal previews while engine renders stay clean', async () => {
    const controller = new AudioEngineController(undefined, 'test', root); const project = createProject('song');
    const previewController = controller as unknown as { ensurePreviewBuilt(project: AIMuseProject): Promise<{ key: string; path: string }> };
    try {
      const preview = await previewController.ensurePreviewBuilt(project); expect(preview.key).toContain('metronome-v1'); expect(preview.path).toContain('metronome-v1');
      expect(peak(decodeWav(await readFile(preview.path)).data[0])).toBeGreaterThan(0.07);
      const output = join(root, 'program.wav'); await controller.render(project, output, 0, 960); expect(peak(decodeWav(await readFile(output)).data[0])).toBe(0);
      project.settings.metronomeEnabled = false; project.revision++;
      const off = await previewController.ensurePreviewBuilt(project); expect(off.key).not.toBe(preview.key); expect(peak(decodeWav(await readFile(off.path)).data[0])).toBe(0);
    } finally { await controller.stop(); }
  });
});
