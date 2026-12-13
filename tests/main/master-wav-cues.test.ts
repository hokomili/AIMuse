import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createProject, createTrack, entityBase, HUMAN_ACTOR, type AIMuseProject, type AsyncJob, type Marker, type MidiClip } from '@aimuse/core';
import type { ExportRequest } from '../../src/common/contracts';
import type { AudioEngineController } from '../../src/main/audio-engine';
import type { AuthorityManager } from '../../src/main/authority-manager';
import { ExportManager, type ExportReport } from '../../src/main/export-manager';
import { mapMasterWavCues } from '../../src/main/master-wav-cues';
import type { ProjectService } from '../../src/main/project-service';
import { renderProjectToWav } from '../../src/main/project-renderer';
import { decodeWav, encodeFloat32Wav } from '../../src/main/wav';
import { inspectWav } from '../../src/main/wav-inspection';
import { normalizeLoudness } from '../../src/main/loudness-normalization';

function add(project: AIMuseProject, name: string, tick: number, changes: Partial<Marker> = {}): Marker {
  const marker: Marker = { ...entityBase('marker'), name, tick, color: '#ff8800', kind: 'cue', ...changes }; project.markers[marker.id] = marker; project.markerOrder.push(marker.id); return marker;
}
function tempoFixture(): AIMuseProject {
  const project = createProject('song'); project.settings.sampleRate = 48_000; project.settings.ppq = 960;
  const a = { ...entityBase('tempo'), tick: 0, bpm: 120, curve: 'step' as const }; const b = { ...entityBase('tempo'), tick: 960, bpm: 60, curve: 'step' as const };
  project.tempoEvents = { [a.id]: a, [b.id]: b }; project.tempoOrder = [a.id, b.id]; return project;
}
function programFixture(layout: 'mono' | 'stereo' = 'stereo'): AIMuseProject {
  const project = tempoFixture(); project.settings.channelLayout = layout;
  const master = Object.values(project.tracks).find(track => track.kind === 'master')!; master.gainDb = 6; master.pan = 0.2;
  const track = createTrack('instrument', 'Cue program', '#ff8800', HUMAN_ACTOR); track.routing.outputTrackId = master.id; project.tracks[track.id] = track; project.trackOrder.unshift(track.id);
  const note = { ...entityBase('note'), startTick: 0, durationTicks: 240, pitch: 69, velocity: 0.8, releaseVelocity: 0.5, channel: 0, probability: 1 };
  const clip: MidiClip = { ...entityBase('clip'), kind: 'midi', trackId: track.id, name: 'Cue phrase', color: track.color, startTick: 0, durationTicks: 480, gainDb: 0, muted: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, notes: { [note.id]: note }, noteOrder: [note.id], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] };
  project.clips[clip.id] = clip; track.clipIds.push(clip.id); return project;
}
async function harness(project: AIMuseProject) {
  const base = process.env.AIMUSE_MASTER_CUE_TEST_ROOT ?? tmpdir(); await mkdir(base, { recursive: true }); const root = await mkdtemp(join(base, 'aimuse-master-cue-'));
  const jobs = new Map<string, AsyncJob<ExportReport>>();
  const service = Object.assign(new EventEmitter(), {
    getProject: (id: string) => id === project.id ? structuredClone(project) : undefined,
    upsertJob: (job: AsyncJob<ExportReport>) => jobs.set(job.id, structuredClone(job)),
    getJob: (id: string) => jobs.get(id),
    cancelJob: (id: string) => { const job = jobs.get(id)!; const cancelled = { ...job, status: 'cancelled' as const }; jobs.set(id, cancelled); return cancelled; },
  }) as unknown as ProjectService;
  const render = vi.fn(async (subject: AIMuseProject, destination: string, startTick?: number, endTick?: number, trackIds?: string[], options?: { skipMasterFader?: boolean; stem?: boolean }) => renderProjectToWav({ project: subject, destination, startTick, endTick, trackIds, ...options }));
  const exports = new ExportManager(service, { render } as unknown as AudioEngineController, {} as AuthorityManager);
  const terminal = async (jobId: string) => { for (let attempt = 0; attempt < 300; attempt++) { const job = jobs.get(jobId)!; if (['completed', 'failed', 'cancelled'].includes(job.status)) return job; await new Promise(resolve => setTimeout(resolve, 5)); } throw new Error('Inert cue export timed out.'); };
  const request = (name: string, changes: Partial<ExportRequest> = {}) => ({ projectId: project.id, kind: 'master' as const, destination: join(root, name + '.wav'), startTick: 0, endTick: 480, ...changes });
  return { root, jobs, render, exports, terminal, request };
}

describe('opt-in master WAV cues', () => {
  it('maps tempo/range frames in saved order, preserves ties and full selected omissions without changing markers', () => {
    const project = tempoFixture(); const late = add(project, 'Late first', 1920); const start = add(project, 'Start é', 480); const ranged = add(project, 'Ranged', 960, { endTick: 970 }); const unicode = add(project, '尾音', 960); const tie = add(project, 'Tie', 960);
    add(project, 'Before', 479); add(project, 'End', 2400); add(project, 'Other kind', 960, { kind: 'marker' }); const before = structuredClone(project);
    const result = mapMasterWavCues(project, 480, 2400); expect(result.durationSamples).toBe(84_000);
    expect(result.cuePoints.map(cue => [cue.cueId, cue.marker.id, cue.frame])).toEqual([[2, late.id, 60_000], [3, start.id, 0], [5, unicode.id, 12_000], [6, tie.id, 12_000]]);
    expect(result.cuePoints[1].label).toBe('Start é'); expect(result.cuePoints[2]).toMatchObject({ labelOmission: expect.stringContaining('complete name') }); expect(result.cuePoints[2]).not.toHaveProperty('label'); expect(result.cueOmissions).toEqual([{ marker: ranged, reason: 'Ranged Cue markers are not point cues.' }]); expect(result.warnings).toHaveLength(2); expect(project).toEqual(before);
    late.name = 'Changed later'; ranged.endTick = 1200; expect(result.cuePoints[0].marker.name).toBe('Late first'); expect(result.cueOmissions[0].marker.endTick).toBe(970);
  });
  it('uses half-open tails and refuses a rounded out-of-output point under a controlled arithmetic override', () => {
    const project = tempoFixture(); const tail = add(project, 'Tail', 2040); add(project, 'End', 2160); expect(mapMasterWavCues(project, 480, 2160).cuePoints.map(cue => [cue.marker.id, cue.frame])).toEqual([[tail.id, 66_000]]);
    // Raw arithmetic override; canonical projects retain PPQ960.
    (project.settings as { ppq: number }).ppq = 32767; const tempo = project.tempoEvents[project.tempoOrder[0]]; tempo.bpm = 300; project.tempoOrder = [tempo.id]; project.markers = {}; project.markerOrder = []; const first = add(project, 'Start', 0); const rounded = add(project, 'Rounded end', 2);
    const result = mapMasterWavCues(project, 0, 3); expect(result.durationSamples).toBe(1); expect(result.cuePoints.map(cue => [cue.marker.id, cue.frame])).toEqual([[first.id, 0]]); expect(result.cueOmissions).toEqual([{ marker: rounded, frame: 1, reason: 'Cue rounds outside the exported frames.' }]);
  });
  it('retains empty default range metadata and refuses malformed arithmetic without PCM allocation', () => {
    const project = tempoFixture(); const before = structuredClone(project); expect(mapMasterWavCues(project)).toMatchObject({ startTick: 0, endTick: 3840, cuePoints: [], cueOmissions: [], warnings: [] });
    for (const [start, end] of [[-1, 10], [0.5, 10], [0, 0], [10, 5], [0, Infinity], [0, Number.MAX_SAFE_INTEGER + 1]]) expect(() => mapMasterWavCues(project, start, end)).toThrow();
    expect(project).toEqual(before); for (const rate of [0, NaN, 0.5]) { (project.settings as { sampleRate: number }).sampleRate = rate; expect(() => mapMasterWavCues(project, 0, 480)).toThrow(/sample rate/); }
  });
  it('admits exactly1000 selected candidates, counts ranged omissions, and rejects1001 without truncation', () => {
    const project = tempoFixture(); for (let i = 0; i < 1000; i++) add(project, 'Point ' + i, 0); expect(mapMasterWavCues(project, 0, 480).cuePoints).toHaveLength(1000);
    add(project, 'Ranged excess', 0, { endTick: 1 }); const before = structuredClone(project); expect(() => mapMasterWavCues(project, 0, 480)).toThrow(/at most 1000/); expect(project).toEqual(before); expect(mapMasterWavCues(project, 1, 480).cuePoints).toEqual([]);
  });
  for (const layout of ['mono', 'stereo'] as const) it('preserves exact legacy bytes, normalized reports and program PCM with ' + layout + ' master cues', async () => {
    const project = programFixture(layout); const start = add(project, 'Start é', 0); const middle = add(project, '中点', 240); const ranged = add(project, 'Range', 120, { endTick: 121 }); const before = structuredClone(project); const h = await harness(project);
    const rawPath = join(h.root, 'reference-raw.wav'); const raw = await renderProjectToWav({ project, destination: rawPath, startTick: 0, endTick: 480, skipMasterFader: true });
    const expected = normalizeLoudness(decodeWav(await readFile(rawPath)), project.settings.masterLufsTarget, Object.values(project.tracks).find(track => track.kind === 'master'), { project, startTick: 0 });
    const outputs = [];
    for (const [name, flag] of [['absent', undefined], ['false', false], ['enabled', true]] as const) { const request = h.request(name, flag === undefined ? {} : { includeCues: flag }); const job = await h.terminal(h.exports.start(request).jobId); expect(job.status).toBe('completed'); outputs.push({ job, bytes: await readFile(request.destination) }); }
    expect(outputs[0].bytes).toEqual(expected.wav); expect(outputs[1].bytes).toEqual(expected.wav); expect(outputs[0].job.result).not.toHaveProperty('cueMetadata'); expect(outputs[1].job.result).not.toHaveProperty('cueMetadata');
    const result = outputs[2].job.result!; expect(result.loudness).toEqual(expected.loudness); expect(result.warnings.slice(0, raw.warnings.length + expected.warnings.length)).toEqual([...raw.warnings, ...expected.warnings]);
    expect(result.cueMetadata!.cuePoints.map(cue => [cue.marker.id, cue.frame])).toEqual([[start.id, 0], [middle.id, 6000]]); expect(result.cueMetadata!.cueOmissions[0].marker).toEqual(ranged); expect(result.warnings).toEqual([...raw.warnings, ...expected.warnings, ...result.cueMetadata!.warnings]);
    expect(decodeWav(outputs[2].bytes).data).toEqual(decodeWav(expected.wav).data); expect(inspectWav(outputs[2].bytes).sampleCues).toEqual([{ id: 2, frame: 0, label: 'Start é' }, { id: 3, frame: 6000 }]); expect(project).toEqual(before);
  });
  it('captures the original project/marker subject through a delayed inert render and retains peer changes', async () => {
    const project = programFixture(); const marker = add(project, 'Captured', 240); const original = structuredClone(project); const h = await harness(project); let started!: () => void; let release!: () => void; const began = new Promise<void>(resolve => { started = resolve; }); const waiting = new Promise<void>(resolve => { release = resolve; });
    h.render.mockImplementationOnce(async (subject, destination, startTick, endTick, trackIds, options) => { started(); await waiting; return renderProjectToWav({ project: subject, destination, startTick, endTick, trackIds, ...options }); });
    const request = h.request('captured', { includeCues: true }); const { jobId } = h.exports.start(request); await began; marker.name = 'Peer name'; marker.tick = 360; marker.revision++; project.revision++; const peer = structuredClone(project); release();
    const job = await h.terminal(jobId); expect(job.status).toBe('completed'); expect(job.result!.cueMetadata).toMatchObject({ revision: original.revision, cuePoints: [{ marker: original.markers[marker.id], frame: 6000 }] }); expect(project).toEqual(peer); expect(h.render).toHaveBeenCalledTimes(1);
  });
  it('rejects malformed/cross-family intent before queuing and leaves destination admission unchanged', async () => {
    const project = programFixture(); const h = await harness(project);
    const invalid: Partial<ExportRequest>[] = [{ includeCues: 'true' as unknown as boolean }, ...(['stems', 'midi', 'dawproject', 'sfx-batch', 'pack'] as const).map(kind => ({ kind, includeCues: true })), { format: 'mp3', includeCues: true }];
    for (const changes of invalid) expect(() => h.exports.start(h.request('invalid', changes))).toThrow(); expect(h.jobs.size).toBe(0); expect(h.render).not.toHaveBeenCalled();
    const destination = h.request('retained').destination; await writeFile(destination, 'retained'); const job = await h.terminal(h.exports.start(h.request('retained', { includeCues: true })).jobId); expect(job.status).toBe('failed'); expect(await readFile(destination, 'utf8')).toBe('retained'); expect(h.render).not.toHaveBeenCalled();
  });
  it('refuses selected candidate overflow before rendering or overwriting an existing destination', async () => {
    const project = programFixture(); for (let i = 0; i < 1001; i++) add(project, 'Point ' + i, 0); const before = structuredClone(project); const h = await harness(project); const request = h.request('retained', { includeCues: true, overwrite: true }); await writeFile(request.destination, 'retained');
    const job = await h.terminal(h.exports.start(request).jobId); expect(job.status).toBe('failed'); expect(job.error!.message).toMatch(/at most 1000/); expect(h.render).not.toHaveBeenCalled(); expect(await readFile(request.destination, 'utf8')).toBe('retained'); expect(project).toEqual(before);
  });
  it('rejects a final frame mismatch without attaching incorrect cues or cleaning the retained raw output', async () => {
    const project = programFixture(); add(project, 'Start', 0); const h = await harness(project); const raw = encodeFloat32Wav([new Float32Array([0.1, -0.2])], 48000);
    h.render.mockImplementationOnce(async (_subject, destination) => { await writeFile(destination, raw); return { destination, durationSamples: 2, warnings: [] }; });
    const request = h.request('mismatch', { includeCues: true }); const job = await h.terminal(h.exports.start(request).jobId); expect(job.status).toBe('failed'); expect(job.error!.message).toMatch(/frames\/rate do not match/); expect(await readFile(request.destination)).toEqual(raw); expect(h.render).toHaveBeenCalledTimes(1);
  });
});
