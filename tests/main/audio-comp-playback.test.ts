import { expectSameBytes, expectSamePcm } from '../fixtures/exact-audio';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { applyProjectTransaction, captureAudioCompPlayback, createProject, createTrack, entityBase, ticksToSamples, type AIMuseProject, type Actor, type AudioClip, type CompSegment, type MediaAsset, type TakeLane } from '@aimuse/core';
import { createAudioCompPlaybackPlan } from '../../src/main/audio-comp-playback';
import { renderAudioClipPcm, renderProjectToWav, RENDER_CACHE_VERSION, type ProjectRenderRequest } from '../../src/main/project-renderer';
import { decodeWav, encodeFloat32Wav } from '../../src/main/wav';
import { playbackCacheKey } from '../../src/main/playback-cache-key';
import { dawProjectXml } from '../../src/main/dawproject-xml';
import { packProjectFolder, readProjectFolder, saveProjectFolder, unpackProjectPack } from '../../src/main/persistence';
import { makeBuiltinDevice, transaction } from '../../src/renderer/editor-helpers';
import { ProjectService } from '../../src/main/project-service';

describe('explicit existing-segment audio comp PCM', () => {
  let root: string, serial = 0, output = 0;
  beforeAll(async () => { root = process.env.AIMUSE_AUDIO_COMP_EVIDENCE_DIR ?? await mkdtemp(join(tmpdir(), 'aimuse-audio-comp-')); await mkdir(root, { recursive: true }); });
  async function fixture() {
    const directory = join(root, 'fixture-' + serial++); await mkdir(directory);
    const project = createProject('song'), track = project.tracks[project.trackOrder[0]]; track.kind = 'audio'; track.compPlaybackEnabled = true;
    const sources: Array<{ asset: MediaAsset; bytes: Buffer; decoded: ReturnType<typeof decodeWav>; path: string }> = [];
    for (const [index, rate] of [[0, 48000], [1, 48000], [2, 44100]] as const) {
      const pcm = Array.from({ length: 2 }, (_, channel) => Float32Array.from({ length: rate }, (_, frame) => index === 0 ? channel ? -0.025 : 0.05 : index === 1 ? channel ? 0.08 : 0.1 : channel ? Math.sin(frame * 0.011) * 0.05 : 0.08 + frame / rate * 0.08));
      const bytes = encodeFloat32Wav(pcm, rate), path = join(directory, 'source-' + index + '.wav'); await writeFile(path, bytes);
      const asset: MediaAsset = { ...entityBase('asset'), kind: 'audio', name: 'Comp source ' + index, mimeType: 'audio/wav', sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length, storage: 'linked', externalPath: path, sampleRate: rate, channels: 2, durationSamples: rate };
      project.assets[asset.id] = asset; sources.push({ asset, bytes, decoded: decodeWav(bytes), path });
    }
    const clips: AudioClip[] = Array.from({ length: 4 }, (_, index) => ({ ...entityBase('clip'), kind: 'audio', trackId: track.id, name: 'Contribution ' + index, color: track.color, startTick: 0, durationTicks: 1920, assetId: sources[index === 3 ? 2 : index === 0 ? 0 : 1].asset.id, gainDb: 0, muted: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, sourceStartSample: 0, sourceDurationSamples: index === 3 ? 44100 : 48000, reverse: false, transposeSemitones: 0, stretchMode: 'repitch', warpMarkers: [] }));
    const lanes: TakeLane[] = [0, 1].map(index => ({ ...entityBase('take'), trackId: track.id, name: 'Lane ' + index, active: true, clipIds: index ? [clips[3].id] : [clips[1].id, clips[2].id] }));
    clips.slice(1).forEach((clip, index) => { clip.takeLaneId = lanes[index === 2 ? 1 : 0].id; });
    for (const clip of clips) { project.clips[clip.id] = clip; track.clipIds.push(clip.id); } for (const lane of lanes) project.takeLanes[lane.id] = lane;
    const segments: CompSegment[] = [[0, 480], [960, 1440]].map(([startTick, endTick], index) => ({ ...entityBase('comp'), trackId: track.id, takeLaneId: lanes[index].id, startTick, endTick }));
    for (const segment of segments) project.compSegments[segment.id] = segment;
    return { project, track, sources, clips, lanes, segments, directory };
  }
  async function render(project: AIMuseProject, options: Partial<ProjectRenderRequest> = {}) {
    const destination = join(root, 'render-' + output++ + '.wav'); const result = await renderProjectToWav({ project, destination, endTick: 1920, ...options }); const bytes = await readFile(destination);
    return { bytes, data: decodeWav(bytes).data, result };
  }
  // Independent oracle: unchanged ordinary clip DSP, then select that clip's samples before summing.
  function selectedPcm(h: Awaited<ReturnType<typeof fixture>>) {
    const frames = ticksToSamples(h.project, 1920), sum: [Float32Array, Float32Array] = [new Float32Array(frames), new Float32Array(frames)];
    for (const id of h.track.clipIds) {
      const clip = h.project.clips[id] as AudioClip; if (clip.muted) continue;
      const source = h.sources.find(source => source.asset.id === clip.assetId)!; const part: [Float32Array, Float32Array] = [new Float32Array(frames), new Float32Array(frames)]; renderAudioClipPcm(h.project, clip, source.decoded, part, new Set());
      const intervals = Object.values(h.project.compSegments).filter(segment => segment.trackId === h.track.id && segment.takeLaneId === clip.takeLaneId).map(segment => [ticksToSamples(h.project, segment.startTick), ticksToSamples(h.project, segment.endTick)]);
      for (let frame = 0; frame < frames; frame++) if (clip.takeLaneId === undefined || intervals.some(([start, end]) => frame >= start && frame < end)) for (let channel = 0; channel < 2; channel++) sum[channel][frame] += part[channel][frame];
    }
    return sum;
  }
  function close(actual: Float32Array[], expected: Float32Array[], tolerance = 1e-7) {
    expect(actual.map(channel => channel.length)).toEqual(expected.map(channel => channel.length)); let error = 0;
    for (let channel = 0; channel < actual.length; channel++) for (let frame = 0; frame < actual[channel].length; frame++) error = Math.max(error, Math.abs(actual[channel][frame] - expected[channel][frame])); expect(error).toBeLessThanOrEqual(tolerance);
  }
  async function flattened(h: Awaited<ReturnType<typeof fixture>>) {
    const project = structuredClone(h.project), pcm = selectedPcm(h), bytes = encodeFloat32Wav(pcm, project.settings.sampleRate), path = join(h.directory, 'selected-reference.wav'); await writeFile(path, bytes);
    const asset = { ...h.sources[0].asset, ...entityBase('asset'), externalPath: path, sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length, durationSamples: pcm[0].length }; project.assets[asset.id] = asset;
    const clip = { ...h.clips[0], ...entityBase('clip'), assetId: asset.id, sourceStartSample: 0, sourceDurationSamples: pcm[0].length, gainDb: 0, reverse: false, transposeSemitones: 0, startTick: 0, durationTicks: 1920, loopEnabled: false, fadeIn: { durationTicks: 0, curve: 'linear' as const }, fadeOut: { durationTicks: 0, curve: 'linear' as const } }; delete clip.takeLaneId;
    for (const id of project.tracks[h.track.id].clipIds) delete project.clips[id]; project.clips[clip.id] = clip; project.tracks[h.track.id].clipIds = [clip.id]; delete project.tracks[h.track.id].compPlaybackEnabled;
    for (const lane of h.lanes) delete project.takeLanes[lane.id]; for (const segment of Object.values(project.compSegments)) if (segment.trackId === h.track.id) delete project.compSegments[segment.id];
    return project;
  }
  function protectedService(project: AIMuseProject) {
    // Real serialized service/reducer/protection, with inert audio/journal/trace; no initialization.
    const audio = Object.assign(new EventEmitter(), { snapshot: vi.fn(() => ({ playing: false, playheadTick: 0 })), prepareProject: vi.fn(async () => undefined), commitPreparedProject: vi.fn(async () => undefined), abortPreparedProject: vi.fn(async () => undefined) }), journal = { appendTransaction: vi.fn(async () => undefined), appendSnapshot: vi.fn(async () => undefined) }, trace = { append: vi.fn(async () => undefined) };
    const service = new ProjectService({ appVersion: 'fixture', checkpointRoot: '/unused-audio-comp-checkpoints', audio, journal, trace } as unknown as ConstructorParameters<typeof ProjectService>[0]);
    const state = service as unknown as { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string }; state.projects.set(project.id, project); state.operationIds.set(project.id, new Map()); state.changes.set(project.id, []); state.activeProjectId = project.id;
    return { service, audio, journal };
  }
  it('gates only assigned contributions, sums same-lane overlaps, ignores active ambiguity and preserves unlaned gaps', async () => {
    const h = await fixture(), before = structuredClone(h.project), actual = await render(h.project); close(actual.data, selectedPcm(h)); expect(h.project).toEqual(before);
    const boundary = ticksToSamples(h.project, 480); expect(actual.data[0][boundary - 1]).toBeCloseTo(0.25, 7); expect(actual.data[0][boundary]).toBeCloseTo(0.05, 7); expect(actual.data[1][boundary]).toBeCloseTo(-0.025, 7);
    h.lanes.forEach(lane => { lane.active = false; }); expectSameBytes((await render(h.project)).bytes, actual.bytes);
  });
  it.each(['empty set', 'empty lane', 'muted clips', 'outside clips'] as const)('keeps only ordinary unlaned audio for %s without fallback or opening an unselected source', async mode => {
    const h = await fixture(); if (mode === 'empty set') h.project.compSegments = {};
    if (mode === 'empty lane') { const lane = { ...entityBase('take'), trackId: h.track.id, name: 'Empty', active: false, clipIds: [] }; h.project.takeLanes[lane.id] = lane; h.segments.forEach(segment => { segment.takeLaneId = lane.id; }); }
    if (mode === 'muted clips') h.clips.slice(1).forEach(clip => { clip.muted = true; }); if (mode === 'outside clips') h.clips.slice(1).forEach(clip => { clip.startTick = 3000; });
    h.sources.slice(1).forEach(source => { h.project.assets[source.asset.id].externalPath = join(h.directory, 'unselected-missing.wav'); });
    const pcm = (await render(h.project)).data; expect(pcm[0].every(sample => sample === Math.fround(0.05))).toBe(true); expect(pcm[1].every(sample => sample === Math.fround(-0.025))).toBe(true);
  });
  it.each(['reverse', 'repitch', 'source trim', 'gain and fades', 'loop', 'later clip'] as const)('preserves original %s source position instead of retriggering at a segment boundary', async change => {
    const h = await fixture(), clip = h.clips[3];
    if (change === 'reverse') clip.reverse = true; if (change === 'repitch') clip.transposeSemitones = 5.25;
    if (change === 'source trim') { clip.sourceStartSample = 2000; clip.sourceDurationSamples -= 2000; }
    if (change === 'gain and fades') { clip.gainDb = -6.25; clip.fadeIn.durationTicks = 1200; clip.fadeOut.durationTicks = 600; }
    if (change === 'loop') { clip.loopEnabled = true; clip.loopLengthTicks = 320; } if (change === 'later clip') { clip.startTick = 300; clip.durationTicks = 1620; }
    close((await render(h.project)).data, selectedPcm(h));
  });
  it.each(['step', 'linear'] as const)('uses absolute rounded tempo %s boundaries and whole-render preroll for crops', async curve => {
    const h = await fixture(), first = h.project.tempoEvents[h.project.tempoOrder[0]]; first.curve = curve; first.bpm = 137; const second = { ...entityBase('tempo'), tick: 700, bpm: 89, curve: 'step' as const }; h.project.tempoEvents[second.id] = second; h.project.tempoOrder.push(second.id);
    h.clips[3].loopEnabled = true; h.clips[3].loopLengthTicks = 300; const whole = await render(h.project), crop = await render(h.project, { startTick: 1001 }); close(whole.data, selectedPcm(h)); expectSamePcm(crop.data, whole.data.map(channel => channel.slice(ticksToSamples(h.project, 1001))));
  });
  it('allows adjacency, contributes zero for a zero-frame rounded interval and rejects invalid frame conversion', async () => {
    const h = await fixture(); h.segments[1].startTick = 480; close((await render(h.project)).data, selectedPcm(h));
    const zero = createAudioCompPlaybackPlan(h.project, h.track.id, () => 0); expect(zero.contributes(h.clips[1], 100)).toBe(false); expect(zero.gateForClip(h.clips[1])!(0)).toBe(false); expect(zero.gateForClip(h.clips[0])).toBeUndefined();
    expect(() => createAudioCompPlaybackPlan(h.project, h.track.id, tick => tick === 0 ? 5 : 0)).toThrow(/frame|sample|range/i); expect(() => createAudioCompPlaybackPlan(h.project, h.track.id, () => NaN)).toThrow();
  });
  it.each(['same lane', 'other lane', 'outside crop'] as const)('refuses whole-set %s overlap and preserves an existing destination without repair', async change => {
    const h = await fixture(); h.segments[1].startTick = 240; if (change === 'same lane') h.segments[1].takeLaneId = h.lanes[0].id;
    if (change === 'outside crop') { h.segments[0].startTick = 3000; h.segments[0].endTick = 4000; h.segments[1].startTick = 3500; h.segments[1].endTick = 4500; }
    const before = structuredClone(h.project), destination = join(h.directory, 'preserve.wav'), bytes = Buffer.from('existing destination'); await writeFile(destination, bytes);
    await expect(renderProjectToWav({ project: h.project, destination, startTick: 0, endTick: 480 })).rejects.toThrow(/overlap/); expectSameBytes(await readFile(destination), bytes); expect(h.project).toEqual(before);
  });
  it('retains omitted/off legacy active-lane PCM and its contributing-comp refusal', async () => {
    const h = await fixture(); delete h.track.compPlaybackEnabled; await expect(render(h.project)).rejects.toThrow(/comp/i); h.track.compPlaybackEnabled = false; await expect(render(h.project)).rejects.toThrow(/comp/i);
    h.project.compSegments = {}; h.lanes[1].active = false; const off = await render(h.project); delete h.track.compPlaybackEnabled; expectSameBytes((await render(h.project)).bytes, off.bytes);
    const legacy = structuredClone(h.project); delete legacy.clips[h.clips[3].id]; legacy.tracks[h.track.id].clipIds.pop(); for (const clip of Object.values(legacy.clips)) delete clip.takeLaneId; legacy.takeLanes = {}; expectSameBytes((await render(legacy)).bytes, off.bytes);
  });
  it('does not gate upstream routing or track DSP tails and preserves stem and cropped processing', async () => {
    const h = await fixture(), upstream = createTrack('audio', 'Unlaned input', '#ca8'), bus = createTrack('aux', 'Ordinary sum', '#abc'); bus.routing.outputTrackId = h.track.routing.outputTrackId; h.track.routing.outputTrackId = bus.id; upstream.routing.outputTrackId = bus.id;
    h.project.tracks[upstream.id] = upstream; h.project.tracks[bus.id] = bus; h.project.trackOrder.splice(1, 0, upstream.id, bus.id);
    const clip = { ...h.clips[0], ...entityBase('clip'), trackId: upstream.id }; h.project.clips[clip.id] = clip; upstream.clipIds.push(clip.id);
    const delay = makeBuiltinDevice(h.track.id, 'delay'); h.project.devices[delay.id] = delay; h.track.deviceIds.push(delay.id); const expected = await flattened(h);
    const actual = await render(h.project); close(actual.data, (await render(expected)).data, 2e-7); close((await render(h.project, { stem: true, trackIds: [bus.id], startTick: 700 })).data, (await render(expected, { stem: true, trackIds: [bus.id], startTick: 700 })).data, 2e-7);
    const withoutInput = structuredClone(h.project); withoutInput.tracks[upstream.id].mute = true; const withoutInputPcm = await render(withoutInput), gap = ticksToSamples(h.project, 800);
    expect(actual.data[0][gap] - withoutInputPcm.data[0][gap]).toBeCloseTo(0.05, 7);
    const ordinary = structuredClone(h.project); h.clips.slice(1).forEach(clip => { ordinary.clips[clip.id].muted = true; }); const ordinaryPcm = await render(ordinary); let tail = 0;
    for (let frame = ticksToSamples(h.project, 480); frame < ticksToSamples(h.project, 960); frame++) tail = Math.max(tail, Math.abs(actual.data[0][frame] - ordinaryPcm.data[0][frame])); expect(tail).toBeGreaterThan(1e-6);
  });
  it('uses an opted-in excluded track as the independent full-source sidechain detector', async () => {
    const h = await fixture(), target = createTrack('audio', 'Keyed target', '#bca'); target.routing.outputTrackId = h.track.routing.outputTrackId; h.project.tracks[target.id] = target; h.project.trackOrder.splice(1, 0, target.id);
    const clip = { ...h.clips[0], ...entityBase('clip'), trackId: target.id }; h.project.clips[clip.id] = clip; target.clipIds.push(clip.id); const compressor = makeBuiltinDevice(target.id, 'compressor'); h.project.devices[compressor.id] = compressor; target.deviceIds.push(compressor.id);
    const sidechain = { ...entityBase('key'), sourceTrackId: h.track.id, destinationDeviceId: compressor.id, busIndex: 0, enabled: true }; h.project.sidechains[sidechain.id] = sidechain;
    const expected = await flattened(h); close((await render(h.project, { stem: true, trackIds: [target.id] })).data, (await render(expected, { stem: true, trackIds: [target.id] })).data, 2e-7);
  });
  it('does not turn an unrelated muted or excluded bad comp into a global blocker', async () => {
    const h = await fixture(), expected = await render(h.project), other = createTrack('audio', 'Excluded bad comp', '#bbb'); other.routing.outputTrackId = h.track.routing.outputTrackId; other.compPlaybackEnabled = true; h.project.tracks[other.id] = other; h.project.trackOrder.splice(1, 0, other.id);
    const lane = { ...entityBase('take'), trackId: other.id, name: 'Bad', clipIds: [], active: true }; h.project.takeLanes[lane.id] = lane;
    for (let index = 0; index < 2; index++) { const segment = { ...entityBase('comp'), trackId: other.id, takeLaneId: lane.id, startTick: 0, endTick: 960 }; h.project.compSegments[segment.id] = segment; }
    other.mute = true; expectSameBytes((await render(h.project)).bytes, expected.bytes); other.mute = false; expectSameBytes((await render(h.project, { trackIds: [h.track.id] })).bytes, expected.bytes);
  });
  it('renders after guarded canonical enable/disable and keys mode and same-revision audible structure', async () => {
    const h = await fixture(); delete h.track.compPlaybackEnabled; const off = playbackCacheKey(h.project, RENDER_CACHE_VERSION), capture = captureAudioCompPlayback(h.project, h.track.id);
    const next = applyProjectTransaction(h.project, transaction(h.project, 'Comp on', [{ kind: 'track.update', trackId: h.track.id, expectedRevision: capture.track.revision, expectedAudioComp: capture, changes: { compPlaybackEnabled: true } }])).project;
    expect(RENDER_CACHE_VERSION).toBe('audio-contract-v56-sampler-zone-gain'); expect(playbackCacheKey(next, RENDER_CACHE_VERSION)).not.toBe(off); close((await render(next)).data, selectedPcm({ ...h, project: next, track: next.tracks[h.track.id] }));
    const sameRevision = structuredClone(h.project); sameRevision.tracks[h.track.id].compPlaybackEnabled = true; expect(playbackCacheKey(sameRevision, RENDER_CACHE_VERSION)).not.toBe(off); const on = playbackCacheKey(sameRevision, RENDER_CACHE_VERSION); sameRevision.compSegments[h.segments[0].id].endTick--; expect(playbackCacheKey(sameRevision, RENDER_CACHE_VERSION)).not.toBe(on);
    sameRevision.tracks[h.track.id].compPlaybackEnabled = false; h.track.compPlaybackEnabled = false; expect(playbackCacheKey(h.project, RENDER_CACHE_VERSION)).toBe(off);
  });
  it('round-trips Save/Open and Pack/Unpack mode, records, omission, PCM and original source bytes', async () => {
    const h = await fixture(), save = await saveProjectFolder(h.project, join(h.directory, 'saved.aimuse'), { appVersion: 'test' }); const reopened = (await readProjectFolder(save.projectPath)).project;
    const pack = await packProjectFolder(save.projectPath, join(h.directory, 'saved.aimusepack')), folder = await unpackProjectPack(pack, join(h.directory, 'unpacked.aimuse')); const restored = (await readProjectFolder(folder)).project;
    for (const project of [reopened, restored]) { expect(project.tracks[h.track.id].compPlaybackEnabled).toBe(true); expect(project.tracks[project.trackOrder.at(-1)!].compPlaybackEnabled).toBeUndefined(); expect(project.takeLanes).toEqual(h.project.takeLanes); expect(project.compSegments).toEqual(h.project.compSegments); expectSameBytes((await render(project)).bytes, (await render(h.project)).bytes); }
    for (const source of h.sources) expectSameBytes(await readFile(source.path), source.bytes);
  });
  it.each(['track', 'track range', 'global range'] as const)('keeps %s human protection ahead of mode, journal and audio effects', async subject => {
    const h = await fixture(); delete h.track.compPlaybackEnabled; const owned = protectedService(h.project), actor: Actor = { id: 'comp-agent', kind: 'agent', name: 'Comp agent', color: '#abc' }, captured = captureAudioCompPlayback(h.project, h.track.id);
    owned.service.acquireLock({ projectId: h.project.id, entityIds: subject === 'track' ? [h.track.id] : [], ...(subject === 'track' ? {} : { range: { ...(subject === 'track range' ? { trackId: h.track.id } : {}), startTick: 1800, endTick: 1900 } }) });
    const edit = transaction(h.project, 'Protected mode', [{ kind: 'track.update', trackId: h.track.id, expectedRevision: captured.track.revision, expectedAudioComp: captured, changes: { compPlaybackEnabled: true } }]), before = owned.service.getProject(h.project.id);
    expect((await owned.service.apply(edit, actor, true)).status).toBe('locked'); expect(owned.service.getProject(h.project.id)).toEqual(before); expect(owned.audio.prepareProject).not.toHaveBeenCalled(); expect(owned.journal.appendTransaction).not.toHaveBeenCalled();
  });
  it('authenticates the mode actor while preserving human lane/segment records and unrelated locks', async () => {
    const h = await fixture(); delete h.track.compPlaybackEnabled; const owned = protectedService(h.project), actor: Actor = { id: 'comp-agent', kind: 'agent', name: 'Comp agent', color: '#abc' }, captured = captureAudioCompPlayback(h.project, h.track.id);
    owned.service.acquireLock({ projectId: h.project.id, entityIds: [h.project.trackOrder.at(-1)!] }); const edit = transaction(h.project, 'Attributed mode', [{ kind: 'track.update', trackId: h.track.id, expectedRevision: captured.track.revision, expectedAudioComp: captured, changes: { compPlaybackEnabled: true } }]);
    expect((await owned.service.apply(edit, actor, true)).status).toBe('committed'); const next = owned.service.getProject(h.project.id)!; expect(next.tracks[h.track.id].updatedBy).toBe(actor.id); expect(next.compSegments).toEqual(h.project.compSegments); expect(next.takeLanes).toEqual(h.project.takeLanes); expect(owned.journal.appendTransaction).toHaveBeenCalledTimes(1);
  });
  it('retains mode flags in truthful DAWproject takes fallback including an empty comp set', async () => {
    const h = await fixture(), result = dawProjectXml(h.project), omission = result.omissions.find(omission => omission.kind === 'takes')!;
    expect(omission.description).toMatch(/not mapped|not transferred/i); expect(omission.data).toMatchObject({ takeLanes: h.project.takeLanes, compSegments: h.project.compSegments, compPlayback: [{ trackId: h.track.id, enabled: true }] });
    h.project.takeLanes = {}; h.project.compSegments = {}; h.track.clipIds = []; h.project.clips = {}; expect(dawProjectXml(h.project).omissions.find(omission => omission.kind === 'takes')!.data).toMatchObject({ compPlayback: [{ trackId: h.track.id, enabled: true }] });
  });
});
