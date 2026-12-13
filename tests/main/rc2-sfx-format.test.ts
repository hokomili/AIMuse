import { mkdir, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { describe, expect, it, vi } from 'vitest';
import { createId, createTrack, entityBase, nowIso, type Actor, type AsyncJob, type MidiClip, type ProjectOperation, type SfxDeliverable } from '@aimuse/core';
import { AudioEngineController } from '../../src/main/audio-engine';
import { AuthorityManager } from '../../src/main/authority-manager';
import { ExportManager } from '../../src/main/export-manager';
import { RecoveryJournal } from '../../src/main/journal';
import { ProjectService } from '../../src/main/project-service';
import { TransactionTraceStore } from '../../src/main/trace-store';
import { decodeWav } from '../../src/main/wav';

const actor: Actor = { id: 'agent-rc2-export', kind: 'agent', name: 'RC2 focused export check', color: '#0284c7' };
const evidenceRoot = process.env.AIMUSE_RC2_EVIDENCE_ROOT;
const wavWarnings = ['RC2 guide voice: MIDI uses the sine guide voice; add Muse Synth for its envelope and filter controls.', 'RC2 tone variant 1: Loudness for audio shorter than 400 ms uses a zero-padded 400 ms measurement window.'];

async function fixture(name: string, approved = true) {
  const root = evidenceRoot ? join(resolve(evidenceRoot), name) : await mkdtemp(join(tmpdir(), `aimuse-rc2-${name}-`));
  if (evidenceRoot) await mkdir(root, { recursive: false });
  const audio = new AudioEngineController();
  const start = vi.spyOn(audio, 'start');
  const projects = new ProjectService({ appVersion: '0.1.0-rc.2', checkpointRoot: join(root, 'checkpoints'), journal: new RecoveryJournal(join(root, 'recovery')), trace: new TransactionTraceStore(join(root, 'traces')), audio });
  await projects.initialize();
  const authority = new AuthorityManager();
  if (approved) expect(await authority.install({ version: 1, id: `rc2-${name}`, issuedAt: nowIso(), expiresAt: new Date(Date.now() + 3_600_000).toISOString(), maxRuntimeMinutes: 60, readRoots: [root], writeRoots: [root], overwritePaths: [], pluginAllowlist: [], allowMicrophone: false, allowMidiInput: false, allowMidiOutput: false })).toEqual({ installed: true });
  const exports = new ExportManager(projects, audio, authority);
  const project = projects.getActiveProject()!;
  const track = createTrack('instrument', 'RC2 guide voice', '#0284c7', actor);
  track.routing.outputTrackId = project.trackOrder.find(id => project.tracks[id].kind === 'master')!;
  const note = { ...entityBase('note', actor), startTick: 0, durationTicks: 240, pitch: 69, velocity: 0.65, releaseVelocity: 0.5, channel: 0, probability: 1 };
  const clip: MidiClip = { ...entityBase('clip', actor), kind: 'midi', trackId: track.id, name: 'RC2 note', color: track.color, startTick: 0, durationTicks: 480, muted: false, gainDb: 0, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, notes: { [note.id]: note }, noteOrder: [note.id], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] };
  const deliverable: SfxDeliverable = { ...entityBase('sfx', actor), name: 'RC2 tone', startTick: 0, endTick: 480, variantCount: 1, tags: ['rc2'], seamlessLoop: false, tailMilliseconds: 0, variation: { seed: 42, pitchRangeSemitones: 0, gainRangeDb: 0, timingRangeMilliseconds: 0 }, targetLufs: -18, namingTemplate: 'tone-{index}', exportFormat: 'wav' };
  async function edit(operations: ProjectOperation[]) {
    expect(await projects.apply({ id: createId('tx'), clientOperationId: createId('rc2'), projectId: project.id, actor, label: 'RC2 export fixture', createdAt: nowIso(), checkpointPolicy: 'none', operations }, actor)).toMatchObject({ status: 'committed' });
  }
  await edit([{ kind: 'track.add', track, index: project.trackOrder.length - 1 }, { kind: 'clip.add', clip }, { kind: 'sfx-deliverable.add', deliverable }]);
  const before = projects.getProject(project.id)!;
  async function terminal(jobId: string): Promise<AsyncJob> {
    for (let n = 0; n < 500; n++) {
      const job = projects.getJob(jobId)!;
      if (['completed', 'failed', 'cancelled', 'waiting-for-user'].includes(job.status)) return job;
      await new Promise<void>(done => setTimeout(done, 5));
    }
    throw new Error('Focused export did not settle.');
  }
  async function save(name: string, job: AsyncJob) {
    await writeFile(join(root, `${name}.json`), JSON.stringify({ job, project: projects.getProject(project.id), nativeStarts: start.mock.calls.length }, null, 2));
    expect(start).not.toHaveBeenCalled();
  }
  return { root, audio, projects, exports, projectId: project.id, before, edit, deliverable, terminal, save };
}

describe('RC2 SFX format truthfulness without native startup', () => {
  for (const format of ['mp3', 'flac'] as const) it(`refuses an explicit ${format} SFX batch without substituting WAV`, async () => {
    const f = await fixture(`refuse-${format}`), destination = join(f.root, 'output');
    const render = vi.spyOn(f.audio, 'render');
    const job = await f.terminal(f.exports.start({ projectId: f.projectId, kind: 'sfx-batch', destination, format }, actor).jobId);
    await f.save('result', job);
    expect(job).toMatchObject({ status: 'failed', ownerActorId: actor.id, error: { code: 'unsupported-audio-render', retryable: false } });
    expect(job.error?.message).toMatch(new RegExp(format, 'i'));
    expect(render).not.toHaveBeenCalled();
    await expect(stat(destination)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(f.projects.getProject(f.projectId)).toEqual(f.before);
  });

  it('keeps explicit and omitted WAV formats byte-identical with truthful manifests', async () => {
    const f = await fixture('wav-default');
    const outputs: Buffer[] = [];
    for (const format of ['wav', undefined] as const) {
      const destination = join(f.root, format ?? 'default');
      const job = await f.terminal(f.exports.start({ projectId: f.projectId, kind: 'sfx-batch', destination, format }, actor).jobId);
      await f.save(format ?? 'default', job);
      expect(job).toMatchObject({ status: 'completed', result: { destination, warnings: wavWarnings } });
      const manifest = JSON.parse(await readFile(join(destination, 'sfx-export.json'), 'utf8'));
      expect(manifest.files).toHaveLength(1);
      expect(manifest.warnings).toEqual(wavWarnings);
      expect(manifest.files[0]).toMatchObject({ deliverableId: f.deliverable.id, file: 'tone-01.wav', variant: 1 });
      const bytes = await readFile(join(destination, 'tone-01.wav'));
      const decoded = decodeWav(bytes);
      expect(decoded.frames).toBeGreaterThan(0);
      expect(decoded.data.some(channel => channel.some(value => Number.isFinite(value) && value !== 0))).toBe(true);
      outputs.push(bytes);
    }
    expect(outputs[0].equals(outputs[1])).toBe(true);
    expect(f.projects.getProject(f.projectId)).toEqual(f.before);
  });

  it('preserves explicit per-deliverable omission warnings in an existing mixed batch', async () => {
    const f = await fixture('mixed-deliverables');
    const omitted = { ...f.deliverable, ...entityBase('sfx', actor), name: 'Unsupported item', exportFormat: 'mp3' as const };
    await f.edit([{ kind: 'sfx-deliverable.add', deliverable: omitted }]);
    const before = f.projects.getProject(f.projectId);
    const destination = join(f.root, 'output');
    const job = await f.terminal(f.exports.start({ projectId: f.projectId, kind: 'sfx-batch', destination }, actor).jobId);
    await f.save('result', job);
    expect(job).toMatchObject({ status: 'completed', result: { warnings: [...wavWarnings, 'Unsupported item: MP3 requires the native codec service.'] } });
    const manifest = JSON.parse(await readFile(join(destination, 'sfx-export.json'), 'utf8'));
    expect(manifest.files).toHaveLength(1);
    expect(manifest.warnings).toEqual([...wavWarnings, 'Unsupported item: MP3 requires the native codec service.']);
    expect(f.projects.getProject(f.projectId)).toEqual(before);
  });

  it('keeps approval and waiting cancellation ahead of destination access', async () => {
    const f = await fixture('waiting-cancel', false), destination = join(f.root, 'output');
    const job = await f.terminal(f.exports.start({ projectId: f.projectId, kind: 'sfx-batch', destination, format: 'mp3' }, actor).jobId);
    expect(job.status).toBe('waiting-for-user');
    const cancelled = f.exports.cancel(job.id)!;
    await f.save('result', cancelled);
    expect(cancelled).toMatchObject({ status: 'cancelled', result: { partial: { output: 'unchanged', project: 'unchanged' } } });
    await expect(stat(destination)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(f.projects.getProject(f.projectId)).toEqual(f.before);
  });

  it('keeps a running WAV cancellation terminal after retained output settles', async () => {
    const f = await fixture('running-cancel'), destination = join(f.root, 'output');
    const realRender = f.audio.render.bind(f.audio);
    let entered!: () => void, release!: () => void;
    const enteredPromise = new Promise<void>(done => { entered = done; });
    const gate = new Promise<void>(done => { release = done; });
    vi.spyOn(f.audio, 'render').mockImplementation(async (...args) => { entered(); await gate; return realRender(...args); });
    const started = f.exports.start({ projectId: f.projectId, kind: 'sfx-batch', destination, format: 'wav' }, actor);
    await enteredPromise;
    expect(f.exports.cancel(started.jobId)?.status).toBe('cancelled');
    release();
    for (let n = 0; n < 500 && f.exports.captureSettledExportReport(started.jobId) === undefined; n++) await new Promise<void>(done => setTimeout(done, 5));
    const job = f.projects.getJob(started.jobId)!;
    await f.save('result', job);
    expect(job).toMatchObject({ status: 'cancelled', result: { partial: { output: 'retained', project: 'unchanged' } } });
    expect((await readFile(join(destination, 'tone-01.wav'))).length).toBeGreaterThan(44);
    expect(f.projects.getProject(f.projectId)).toEqual(f.before);
  });
});
