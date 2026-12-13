import { isFixtureChild } from '../fixtures/owned-source-root';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, expect, it, vi } from 'vitest';
import { applyProjectTransaction, createProject, createTrack, entityBase, HUMAN_ACTOR, type AIMuseProject, type AudioClip, type MediaAsset } from '@aimuse/core';
import { MediaManager, analyzePcm } from '../../src/main/media-manager';
import { ProjectService } from '../../src/main/project-service';
import type { AuthorityManager } from '../../src/main/authority-manager';
import type { AudioTrimRequest } from '../../src/common/audio-source-trim';
import * as bytesModule from '../../src/main/read-wav-bytes';
import * as wav from '../../src/main/wav';
import * as inspection from '../../src/main/wav-inspection';
import * as persistence from '../../src/main/persistence';
import { transaction } from '../../src/renderer/editor-helpers';

const output = process.env.AIMUSE_MEDIA_SOURCE_READ_ADMISSION_ROOT;
if (!output) throw new Error('Explicit owned Media read admission root required.');
const root: string = output;
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
type Meta = { path: string; bytes: number; sha256: string };
const meta = async (path: string): Promise<Meta> => { const data = await readFile(path); return { path, bytes: data.length, sha256: hash(data) }; };
type Deferred = { entered: Promise<void>; enter(): void; wait: Promise<void>; release(): void };
function deferred(): Deferred {
  let enter!: () => void, release!: () => void;
  return { entered: new Promise<void>(resolve => { enter = resolve; }), enter: () => enter(), wait: new Promise<void>(resolve => { release = resolve; }), release: () => release() };
}
type Source = { projectId: string; asset: MediaAsset; path: string; bytes: Buffer };
type State = { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
type Scene = {
  path: string; projects: ProjectService; state: State; media: MediaManager; sources: Source[]; primaryId: string; secondId: string; trackId: string; clipId: string;
  audio: { prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  gates: Deferred[]; pending: Promise<unknown>[]; writeTasks: Promise<unknown>[]; reads: { path: string; status: string }[]; writes: string[]; derived: number; observations: unknown[]; activeReads: number; maxReads: number;
  beforeRead?: (path: string, index: number) => Promise<void>; beforeWrite?: (path: string, index: number) => Promise<void>; beforeDerived?: (index: number) => Promise<void>;
};
const declared: { title: string; profile: string }[] = [], profiles: Meta[] = [];
let active: Scene | undefined, title = '';
function track<T>(s: Scene, request: Promise<T>): Promise<T> { s.pending.push(request); void request.catch(() => undefined); return request; }
function gate(s: Scene) { const value = deferred(); s.gates.push(value); return value; }
function check(name: string, body: () => Promise<void>) {
  const profile = join(root, 'profiles', 'main-' + hash(name).slice(0, 24) + '.json'); declared.push({ title: name, profile });
  it(name, async () => {
    title = name; active = undefined; let error: string | undefined;
    try { await body(); } catch (cause) { error = String(cause); throw cause; }
    finally {
      const s = active as Scene | undefined;
      if (s) { for (const value of s.gates) value.release(); await Promise.allSettled(s.pending); await Promise.allSettled(s.writeTasks); }
      const outputs: Meta[] = [], absences: string[] = [], readErrors: string[] = [];
      for (const path of [...new Set(s ? [...s.sources.map(row => row.path), ...s.writes] : [])]) {
        if (!s || !isFixtureChild(s.path, path)) { readErrors.push('Fixture path escaped owner: ' + path); continue; }
        try { outputs.push(await meta(path)); } catch (cause) { if ((cause as NodeJS.ErrnoException).code === 'ENOENT') absences.push(path); else readErrors.push(String(cause)); }
      }
      const data = JSON.stringify({ title: name, error, observations: s?.observations, reads: s?.reads, writes: s?.writes, derived: s?.derived, maxSimultaneousReads: s?.maxReads, current: s ? [s.projects.getProject(s.primaryId), s.projects.getProject(s.secondId)] : [], calls: s ? { prepares: s.audio.prepareProject.mock.calls, commits: s.audio.commitPreparedProject.mock.calls, aborts: s.audio.abortPreparedProject.mock.calls, journal: s.journal.appendTransaction.mock.calls, history: s.journal.appendSnapshot.mock.calls } : undefined, outputs, absences, readErrors, qualification: 'Actual MediaManager/ProjectService/Core, tiny owned WAV reads/cache writes and ordinary history; fake graph/journal/trace and controlled read/write/derive gates. No native engine, initialization, system/provider/full-process memory or formal campaign.' }, null, 2) + '\n';
      await mkdir(join(root, 'profiles'), { recursive: true }); await writeFile(profile, data, { flag: 'wx' }); profiles.push(await meta(profile)); vi.restoreAllMocks(); expect(readErrors).toEqual([]);
    }
  });
}
afterAll(async () => { await writeFile(join(root, 'main-case-subjects.json'), JSON.stringify({ declared, files: profiles }, null, 2) + '\n', { flag: 'wx' }); });

async function fixture(): Promise<Scene> {
  const path = join(root, 'case-' + hash(title).slice(0, 24)); await mkdir(path, { recursive: true });
  const audio = Object.assign(new EventEmitter(), { snapshot: vi.fn(() => ({ playing: false, playheadTick: 0 })), prepareProject: vi.fn(async () => undefined), commitPreparedProject: vi.fn(async () => undefined), abortPreparedProject: vi.fn(async () => undefined) });
  const journal = { appendTransaction: vi.fn(async () => undefined), appendSnapshot: vi.fn(async () => undefined) }, trace = { append: vi.fn(async () => undefined) };
  const projects = new ProjectService({ appVersion: 'fixture', checkpointRoot: join(path, 'unused-checkpoints'), audio, journal, trace } as unknown as ConstructorParameters<typeof ProjectService>[0]), state = projects as unknown as State;
  const primary = createProject('song', 'Primary reads'), second = createProject('song', 'Cross-project reads'), trackRow = createTrack('audio', 'Destination', '#abc'), sources: Source[] = [];
  for (let index = 0; index < 6; index++) {
    const owner = index === 5 ? second : primary, source = join(path, 'source-' + index + '.wav'), data = wav.encodeFloat32Wav([new Float32Array(64).fill(0.125 + index / 32)], 8000, false);
    await writeFile(source, data, { flag: 'wx' }); const asset: MediaAsset = { ...entityBase('asset'), kind: 'audio', name: 'Source ' + index, mimeType: 'audio/wav', sha256: hash(data), byteLength: data.length, storage: 'linked', externalPath: source, sampleRate: 8000, channels: 1, durationSamples: 64, source: 'import' }; owner.assets[asset.id] = asset; sources.push({ projectId: owner.id, asset, path: source, bytes: data });
  }
  const clip: AudioClip = { ...entityBase('clip'), kind: 'audio', trackId: trackRow.id, assetId: sources[1].asset.id, name: 'Processed source', color: '#abc', startTick: 0, durationTicks: 4, muted: false, gainDb: -3, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, sourceStartSample: 0, sourceDurationSamples: 64, transposeSemitones: 0, stretchMode: 'repitch', reverse: false, warpMarkers: [] };
  const seeded = applyProjectTransaction(primary, transaction(primary, 'Seed tiny source clip', [{ kind: 'track.add', track: trackRow }, { kind: 'clip.add', clip }])).project;
  for (const project of [seeded, second]) { state.projects.set(project.id, project); state.operationIds.set(project.id, new Map()); state.changes.set(project.id, []); }
  state.activeProjectId = primary.id; for (const row of sources) projects.registerAssetSource(row.asset.id, row.path);
  const media = new MediaManager(join(path, 'managed'), projects, {} as AuthorityManager), s: Scene = { path, projects, state, media, sources, primaryId: primary.id, secondId: second.id, trackId: trackRow.id, clipId: clip.id, audio, journal, gates: [], pending: [], writeTasks: [], reads: [], writes: [], derived: 0, observations: [{ initial: [structuredClone(seeded), structuredClone(second)] }], activeReads: 0, maxReads: 0 }; active = s;
  const read = bytesModule.readBoundedWavBytes;
  vi.spyOn(bytesModule, 'readBoundedWavBytes').mockImplementation(async (...args) => {
    if (!isFixtureChild(path, args[0])) throw new Error('Read outside owned case.');
    const index = s.reads.length, record = { path: args[0], status: 'pending' }; s.reads.push(record); s.activeReads++; s.maxReads = Math.max(s.maxReads, s.activeReads);
    try { await s.beforeRead?.(args[0], index); const result = await read(...args); record.status = 'completed'; return result; } catch (cause) { record.status = String(cause); throw cause; } finally { s.activeReads--; }
  });
  const write = persistence.atomicWriteFile;
  vi.spyOn(persistence, 'atomicWriteFile').mockImplementation((...args) => {
    if (!isFixtureChild(path, args[0])) throw new Error('Write outside owned case.');
    const index = s.writes.length; s.writes.push(args[0]); const task = (async () => { await s.beforeWrite?.(args[0], index); return write(...args); })(); s.writeTasks.push(task); return task;
  });
  const derive = projects.applyDerived.bind(projects);
  vi.spyOn(projects, 'applyDerived').mockImplementation(async (...args) => { const index = s.derived++; await s.beforeDerived?.(index); return derive(...args); });
  return s;
}
const current = (s: Scene, id = s.primaryId) => s.projects.getProject(id)!;
function processed(s: Scene) { const project = current(s), clip = project.clips[s.clipId] as AudioClip, asset = project.assets[clip.assetId]; return { projectId: project.id, clipId: clip.id, expectedProjectRevision: project.revision, expectedClipRevision: clip.revision, expectedAssetRevision: asset.revision, expectedAssetSha256: asset.sha256 }; }
function trim(s: Scene): AudioTrimRequest { const row = s.sources[2]; return { projectId: row.projectId, assetId: row.asset.id, expectedAssetRevision: row.asset.revision, expectedAssetSha256: row.asset.sha256, sourceStartFrame: 0, sourceEndFrame: 64, thresholdDb: -60, preRollMilliseconds: 0, postRollMilliseconds: 0 }; }
function analyze(s: Scene, index = 4) { const row = s.sources[index]; return track(s, s.media.analyze(row.projectId, row.asset.id)); }
function place(s: Scene, tick = 10, index = 3) { const row = s.sources[index]; return track(s, s.media.createAudioClip(row.projectId, row.asset.id, s.trackId, tick)); }
function firstReadGate(s: Scene) { const value = gate(s); s.beforeRead = async (_path, index) => { if (index === 0) { value.enter(); await value.wait; } }; return value; }
function waveform(s: Scene, index = 0) { const row = s.sources[index]; return track(s, s.media.waveform(row.projectId, row.asset.id)); }

check('Media source admission serializes five consumers across reads cache writes and derived registration', async () => {
  const s = await fixture(), readGate = firstReadGate(s), writeGate = gate(s), deriveGate = gate(s);
  s.beforeWrite = async () => { writeGate.enter(); await writeGate.wait; }; s.beforeDerived = async index => { if (index === 0) { deriveGate.enter(); await deriveGate.wait; } };
  const first = waveform(s); await readGate.entered; const processedRequest = track(s, s.media.processedWaveform(processed(s))), trimRequest = track(s, s.media.findSourceTrim(trim(s))), analysis = analyze(s, 5), placement = place(s);
  expect(s.reads).toHaveLength(1); readGate.release(); await writeGate.entered;
  expect(s.reads.map(row => row.path)).toEqual([s.sources[0].path, s.sources[1].path, s.sources[2].path, s.sources[5].path]); expect(s.derived).toBe(0);
  writeGate.release(); await deriveGate.entered; expect(s.reads).toHaveLength(4); deriveGate.release();
  const result = await Promise.all([first, processedRequest, trimRequest, analysis, placement]); s.observations.push({ result });
  expect(s.reads.map(row => row.path)).toEqual([0, 1, 2, 5, 3].map(index => s.sources[index].path)); expect(s.maxReads).toBe(1); expect(s.journal.appendTransaction).toHaveBeenCalledTimes(2);
});
check('Media source admission shares32 slots and readonly coalescing without accepting overflow effects', async () => {
  const s = await fixture(), blocked = firstReadGate(s), first = waveform(s); await blocked.entered;
  const duplicate = s.media.waveform(s.sources[0].projectId, s.sources[0].asset.id); expect(duplicate).toBe(first);
  const requests = Array.from({ length: 31 }, (_, index) => place(s, 100 + index)); const before = structuredClone(current(s));
  await expect(analyze(s)).rejects.toThrow('Source read queue is full'); await expect(waveform(s, 1)).rejects.toThrow('Waveform queue is full'); await expect(track(s, s.media.processedWaveform(processed(s)))).rejects.toThrow('Source read queue is full'); await expect(track(s, s.media.findSourceTrim(trim(s)))).rejects.toThrow('Source read queue is full');
  expect(s.reads).toHaveLength(1); expect(current(s)).toEqual(before); expect(s.journal.appendTransaction).not.toHaveBeenCalled(); expect(s.writes).toEqual([]);
  blocked.release(); await first; const clips = await Promise.all(requests); expect(new Set(clips.map(clip => clip.id)).size).toBe(31); expect(s.journal.appendTransaction).toHaveBeenCalledTimes(31);
  await waveform(s, 1); expect(s.maxReads).toBe(1);
});
check('Media source admission releases failed readonly work and permits a fresh same-key request', async () => {
  const s = await fixture(); s.beforeRead = async (_path, index) => { if (index === 0) throw new Error('Owned read failure'); };
  const failed = waveform(s), next = analyze(s); await expect(failed).rejects.toThrow('Owned read failure'); await next;
  const fresh = waveform(s); expect(fresh).not.toBe(failed); await fresh; expect(s.reads).toHaveLength(3); expect(s.journal.appendTransaction).toHaveBeenCalledTimes(1);
});
check('Media queued analysis refuses replacement identity before reading or derived cache effects', async () => {
  const s = await fixture(), blocked = firstReadGate(s), first = waveform(s); await blocked.entered; const request = analyze(s), row = s.sources[4], project = current(s);
  const changed = applyProjectTransaction(project, transaction(project, 'Replace queued source', [{ kind: 'asset.delete', assetId: row.asset.id }, { kind: 'asset.add', asset: { ...row.asset, name: 'Replacement' } }])).project; s.state.projects.set(project.id, changed);
  blocked.release(); await first; await expect(request).rejects.toThrow('changed while analysis was queued'); expect(s.reads).toHaveLength(1); expect(s.writes).toEqual([]); expect(current(s)).toEqual(changed); expect(s.journal.appendTransaction).not.toHaveBeenCalled();
});
check('Media queued WAV placement refuses source redirection before source allocation or clip effects', async () => {
  const s = await fixture(), blocked = firstReadGate(s), first = waveform(s); await blocked.entered; const request = place(s), before = structuredClone(current(s)); s.projects.registerAssetSource(s.sources[3].asset.id, s.sources[4].path);
  blocked.release(); await first; await expect(request).rejects.toThrow('WAV placement was queued'); expect(s.reads).toHaveLength(1); expect(s.writes).toEqual([]); expect(current(s)).toEqual(before); expect(s.journal.appendTransaction).not.toHaveBeenCalled();
});
check('Media analysis retains completed cache on late source change and releases the next queued read', async () => {
  const s = await fixture(), deriveGate = gate(s); s.beforeDerived = async index => { if (index === 0) { deriveGate.enter(); await deriveGate.wait; } };
  const request = analyze(s); await deriveGate.entered; const next = waveform(s), row = s.sources[4], project = current(s);
  const changed = applyProjectTransaction(project, transaction(project, 'Late replacement', [{ kind: 'asset.delete', assetId: row.asset.id }, { kind: 'asset.add', asset: { ...row.asset, name: 'Late replacement' } }])).project; s.state.projects.set(project.id, changed); const saved = await Promise.all(s.writes.map(meta)); expect(saved).toHaveLength(3); expect(s.reads).toHaveLength(1);
  deriveGate.release(); await expect(request).rejects.toThrow('changed while analysis was being prepared'); await next; expect(await Promise.all(s.writes.map(meta))).toEqual(saved); expect(current(s)).toEqual(changed); expect(s.journal.appendTransaction).not.toHaveBeenCalled();
});
check('Media queued analysis writes remain distinct operations and keep exact actor identity', async () => {
  const s = await fixture(), blocked = firstReadGate(s), first = waveform(s); await blocked.entered;
  const actor = { ...HUMAN_ACTOR, id: 'captured-analysis-human' }, row = s.sources[4], a = track(s, s.media.analyze(row.projectId, row.asset.id, actor)), b = track(s, s.media.analyze(row.projectId, row.asset.id, actor)); blocked.release(); await first;
  const [left, right] = await Promise.all([a, b]); expect(left.analysis).toEqual(right.analysis); expect(left.analysisAssetId).not.toBe(right.analysisAssetId); expect(s.journal.appendTransaction).toHaveBeenCalledTimes(2);
  for (const id of [left.analysisAssetId, left.waveformAssetId, left.spectrogramAssetId, right.analysisAssetId, right.waveformAssetId, right.spectrogramAssetId]) expect(current(s).assets[id].createdBy).toBe(actor.id);
});
check('Media compressed metadata placement bypasses a full WAV queue without reading the source', async () => {
  const s = await fixture(), project = current(s), compressed: MediaAsset = { ...entityBase('asset'), kind: 'audio', name: 'Metadata only compressed source', mimeType: 'audio/mp3', sha256: 'a'.repeat(64), byteLength: 3, storage: 'embedded', sampleRate: 8000, channels: 1, durationSamples: 64, source: 'import' };
  s.state.projects.set(project.id, applyProjectTransaction(project, transaction(project, 'Seed compressed metadata', [{ kind: 'asset.add', asset: compressed }])).project);
  const blocked = firstReadGate(s), first = waveform(s); await blocked.entered; const queued = Array.from({ length: 31 }, (_, index) => place(s, 200 + index));
  const clip = await track(s, s.media.createAudioClip(project.id, compressed.id, s.trackId, 20)); expect(clip.assetId).toBe(compressed.id); expect(s.reads).toHaveLength(1); expect(s.journal.appendTransaction).toHaveBeenCalledTimes(1);
  blocked.release(); await first; await Promise.all(queued);
});
check('Media source admission keeps immediate validation ahead of full queue refusal', async () => {
  const s = await fixture(), blocked = firstReadGate(s), first = waveform(s); await blocked.entered; const queued = Array.from({ length: 31 }, (_, index) => place(s, 300 + index));
  await expect(track(s, s.media.analyze('missing-project', 'missing-asset'))).rejects.toThrow('Audio asset does not exist');
  await expect(track(s, s.media.createAudioClip(s.primaryId, 'missing', s.trackId, 0))).rejects.toThrow('Audio asset does not exist');
  await expect(track(s, s.media.processedWaveform({ secret: 'not accepted' }))).rejects.toThrow(); await expect(track(s, s.media.findSourceTrim({}))).rejects.toThrow();
  expect(s.reads).toHaveLength(1); blocked.release(); await first; await Promise.all(queued);
});
check('Media admitted analysis preserves numerical outputs cache identities and ordinary Undo Redo', async () => {
  const s = await fixture(), row = s.sources[4], expected = analyzePcm(wav.decodeWav(row.bytes), row.asset.id), before = structuredClone(current(s)), result = await analyze(s);
  expect(result.analysis).toEqual(expected); const ids = [result.analysisAssetId, result.waveformAssetId, result.spectrogramAssetId], paths = ids.map(id => s.projects.getAssetSource(s.primaryId, id)!); const saved = await Promise.all(paths.map(meta));
  expect(JSON.parse((await readFile(paths[0])).toString())).toEqual(JSON.parse(JSON.stringify(expected))); expect(current(s).assets[row.asset.id]).toEqual(before.assets[row.asset.id]);
  for (let index = 0; index < 2; index++) { expect(await s.projects.undo(s.primaryId)).toMatchObject({ status: 'committed' }); expect(ids.every(id => !current(s).assets[id])).toBe(true); expect(await s.projects.redo(s.primaryId)).toMatchObject({ status: 'committed' }); expect(ids.map(id => current(s).assets[id].sha256)).toEqual(saved.map(value => value.sha256)); }
  expect(await Promise.all(paths.map(meta))).toEqual(saved); expect(await readFile(row.path)).toEqual(row.bytes); expect(s.reads).toHaveLength(1);
});
check('Media queued verified WAV retains identity and decoded capacity refusal before decode', async () => {
  const s = await fixture(), row = s.sources[4], inspect = inspection.inspectWav(row.bytes); vi.spyOn(inspection, 'inspectWav').mockReturnValue({ ...inspect, frames: 256 * 1024 * 1024 / 4 + 1 });
  const decode = vi.spyOn(wav, 'decodeWav'); await expect(analyze(s)).rejects.toThrow('256 MiB per-source limit'); expect(decode).not.toHaveBeenCalled(); expect(s.writes).toEqual([]); expect(s.journal.appendTransaction).not.toHaveBeenCalled();
  vi.mocked(inspection.inspectWav).mockRestore(); const changed = Buffer.from(row.bytes); changed[changed.length - 1] ^= 1; await writeFile(row.path, changed);
  await expect(analyze(s)).rejects.toThrow('no longer matches its recorded asset identity'); expect(decode).not.toHaveBeenCalled(); expect(s.writes).toEqual([]);
});
check('Media failed analysis cache write releases admission without retry and preserves later placement', async () => {
  const s = await fixture(); s.beforeWrite = async () => { throw new Error('Owned cache write failure'); };
  const failed = analyze(s), next = place(s); await expect(failed).rejects.toThrow('Owned cache write failure'); const clip = await next;
  expect(current(s).clips[clip.id]).toMatchObject({ id: clip.id, assetId: clip.assetId, trackId: clip.trackId, startTick: clip.startTick, durationTicks: clip.durationTicks }); expect(s.reads).toHaveLength(2); expect(s.writes).toHaveLength(3); expect(s.journal.appendTransaction).toHaveBeenCalledTimes(1); expect(Object.values(current(s).assets).some(asset => asset.kind === 'analysis')).toBe(false);
});
