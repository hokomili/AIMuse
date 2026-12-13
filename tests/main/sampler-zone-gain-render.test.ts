import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { tmpdir } from 'node:os';
import { createProject, entityBase, ticksToSamples, validateProjectIntegrity, type AIMuseProject, type AutomationLane, type MediaAsset, type MidiClip } from '@aimuse/core';
import { makeBuiltinDevice } from '../../src/renderer/editor-helpers';
import { RENDER_CACHE_VERSION, renderProjectToWav } from '../../src/main/project-renderer';
import { decodeWav, encodeFloat32Wav } from '../../src/main/wav';
import { renderSamplerClip } from '../../src/main/sampler-renderer';
import * as wavSource from '../../src/main/render-wav-source';

type FileMeta = { path: string; bytes: number; sha256: string };
type CaseContext = { directory: string; files: FileMeta[]; observations: unknown[] };
const parentStage = process.env.AIMUSE_ZONE_GAIN_STAGE === 'parent';
const prefix = parentStage ? 'parent-gain' : 'current-gain';
const declared: { title: string; profile: string }[] = [], profiles: FileMeta[] = [];
let root: string;
const key = (title: string) => createHash('sha256').update(title).digest('hex').slice(0, 24);
async function meta(path: string): Promise<FileMeta> { const bytes = await readFile(path); return { path, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }; }
const json = (value: unknown) => JSON.stringify(value, (_name, item) => item === undefined ? { unset: true } : item, 2) + '\n';
beforeAll(async () => { root = process.env.AIMUSE_ZONE_GAIN_RUN_ROOT ?? await mkdtemp(join(tmpdir(), 'aimuse-zone-gain-')); await mkdir(root, { recursive: true }); });
function check(title: string, body: (context: CaseContext) => Promise<void>) {
  const identity = key(title); declared.push({ title, profile: '' });
  it(title, async () => {
    const directory = join(root, identity); await mkdir(directory);
    const context: CaseContext = { directory, files: [], observations: [] }; let error: string | undefined;
    try { await body(context); } catch (cause) { error = String(cause); throw cause; }
    finally {
      const profile = join(root, prefix + '-' + identity + '.json');
      await writeFile(profile, json({ title, stage: parentStage ? 'parent' : 'current', files: context.files, observations: context.observations, error, qualification: 'New tiny owned offline Source subjects only. Exact serialized project/source inputs; no actual Main/native/device/playback/acoustic/formal/consumer action.' }), { flag: 'wx' });
      profiles.push(await meta(profile));
    }
  });
}
afterAll(async () => { await writeFile(join(root, prefix + '-case-subjects.json'), json({ declared: declared.map(row => ({ title: row.title, profile: join(root, prefix + '-' + key(row.title) + '.json') })), files: profiles }), { flag: 'wx' }); });

async function fixture(context: CaseContext, mode: 'base' | 'zone' | 'opted' | 'drums') {
  const project = createProject('song', 'Tiny owned zone gain subject'), track = project.tracks[project.trackOrder[0]];
  const assets: MediaAsset[] = [];
  for (const [index, name] of ['base', 'zone-a', 'zone-b'].entries()) {
    const data = [Float32Array.from({ length: 1024 }, (_, i) => ((i + index * 3) % 17 - 8) / 32), Float32Array.from({ length: 1024 }, (_, i) => (8 - (i + index * 2) % 11) / 64)];
    const bytes = encodeFloat32Wav(data, 48000), path = join(context.directory, name + '.wav'); await writeFile(path, bytes, { flag: 'wx' });
    const asset: MediaAsset = { ...entityBase('asset'), kind: 'audio', name: name + '.wav', mimeType: 'audio/wav', sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length, storage: 'managed-cache', externalPath: path, sampleRate: 48000, channels: 2, durationSamples: 1024 };
    project.assets[asset.id] = asset; assets.push(asset); context.files.push(await meta(path));
  }
  const device = makeBuiltinDevice(track.id, mode === 'drums' ? 'drum-rack' : 'sampler'); project.devices[device.id] = device; track.deviceIds.push(device.id);
  if (mode === 'drums') device.drumRack = { pads: [{ note: 36, assetId: assets[0].id, gainDb: -2, tuneSemitones: 0.25, chokeGroup: 1, velocityLayers: [{ assetId: assets[1].id, lower: 0, upper: 0.5, gainDb: -3, tuneSemitones: 1 }] }] };
  else {
    device.parameters.attack.value = 0; device.parameters.release.value = 0.02;
    device.sampler = { assetId: assets[0].id, rootNote: 60, sourceStartSample: 8, sourceDurationSamples: 512, loopEnabled: true, loopCrossfadeSamples: 16 };
    if (mode !== 'base') device.sampler.keyZones = [
      { assetId: assets[1].id, rootNote: 60, lowerKey: 60, upperKey: 60, gainDb: -6, tuneSemitones: 0.5, sourceStartSample: 16, sourceDurationSamples: 256, reverse: true, loopEnabled: true, loopCrossfadeSamples: 32, envelope: { attackSeconds: 0.001, decaySeconds: 0.002, sustainLevel: 0.4, releaseSeconds: 0.005 }, ...(mode === 'opted' ? { automation: { id: 'zone_a', gain: true as const } } : {}) },
      { assetId: assets[2].id, rootNote: 61, lowerKey: 61, upperKey: 61, gainDb: 1.5, ...(mode === 'opted' ? { automation: { id: 'zone_b', gain: true as const } } : {}) },
    ];
  }
  const notes = [
    { ...entityBase('note'), pitch: mode === 'drums' ? 36 : 60, startTick: 0, durationTicks: 30, channel: 0, velocity: 0.4, releaseVelocity: 0.5, probability: 1 },
    { ...entityBase('note'), pitch: mode === 'drums' ? 36 : mode === 'base' ? 62 : 61, startTick: 40, durationTicks: 40, channel: 0, velocity: 0.75, releaseVelocity: 0.5, probability: 1 },
  ];
  const volume = { ...entityBase('cc'), tick: 4, controller: 7, value: 0.5, channel: 0 }, expression = { ...entityBase('cc'), tick: 12, controller: 11, value: 0.75, channel: 0 };
  const clip: MidiClip = { ...entityBase('clip'), kind: 'midi', name: 'Tiny phrase', trackId: track.id, color: track.color, startTick: 0, durationTicks: 240, gainDb: -2, muted: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: mode !== 'drums', ...(mode !== 'drums' ? { loopLengthTicks: 120 } : {}), notes: Object.fromEntries(notes.map(note => [note.id, note])), noteOrder: notes.map(note => note.id), controls: { [volume.id]: volume, [expression.id]: expression }, controlOrder: [volume.id, expression.id], pitchBends: {}, pitchBendOrder: [] };
  project.clips[clip.id] = clip; track.clipIds.push(clip.id);
  if (mode === 'base' || mode === 'opted' || mode === 'drums') {
    const points = [{ ...entityBase('point'), tick: 8, value: 0.75, curve: 'linear' as const }, { ...entityBase('point'), tick: 80, value: 0.5, curve: 'hold' as const }];
    const lane: AutomationLane = { ...entityBase('lane'), trackId: track.id, target: { kind: 'device', deviceId: device.id, parameterId: 'gain' }, points: Object.fromEntries(points.map(point => [point.id, point])), pointOrder: points.map(point => point.id), armed: false, visible: false };
    project.automationLanes[lane.id] = lane; track.automationLaneIds.push(lane.id);
  }
  // Run the parent and current against the exact same serialized project shape.
  const file = join(context.directory, 'input-project.json'), serialized = JSON.stringify(project, null, 2) + '\n'; await writeFile(file, serialized, { flag: 'wx' }); context.files.push(await meta(file));
  const canonical = JSON.parse(serialized) as AIMuseProject; validateProjectIntegrity(canonical);
  return { project: canonical, projectFile: file, sourceFiles: context.files.filter(item => item.path.endsWith('.wav')), deviceId: device.id };
}
async function capture(context: CaseContext, mode: 'base' | 'zone' | 'opted' | 'drums', analysisOnly = false) {
  const h = await fixture(context, mode), before = JSON.stringify(h.project), destination = join(context.directory, analysisOnly ? 'unused-analysis.wav' : 'parent.wav');
  const result = await renderProjectToWav({ project: h.project, destination, endTick: 240, analysisOnly });
  expect(result.durationSamples).toBe(6000); expect(JSON.stringify(h.project)).toBe(before);
  for (const source of h.sourceFiles) expect(await meta(source.path)).toEqual(source);
  const wav = analysisOnly ? undefined : await meta(destination); if (wav) context.files.push(wav);
  if (analysisOnly) expect(result.analysis).toBeDefined(); else expect(wav!.bytes).toBeGreaterThan(44);
  context.observations.push({ mode, cacheVersion: RENDER_CACHE_VERSION, request: { projectFile: await meta(h.projectFile), endTick: 240, analysisOnly }, sourceFiles: h.sourceFiles, output: wav, result, inputUnchanged: true });
}
if (parentStage) {
  check('parent capture base with shared gain and envelope', context => capture(context, 'base'));
  check('parent capture static zone region reverse overlap and envelope', context => capture(context, 'zone'));
  check('parent capture explicit opt-in metadata with global gain', context => capture(context, 'opted'));
  check('parent capture Drum Rack layer through the shared sample voice', context => capture(context, 'drums'));
  check('parent capture complete analysis for an opted-in legacy mix', context => capture(context, 'opted', true));
}

let currentSequence = 0;
async function currentRender(context: CaseContext, project: AIMuseProject, startTick = 0, endTick = 240, analysisOnly = false) {
  expect(RENDER_CACHE_VERSION).toBe('audio-contract-v56-sampler-zone-gain');
  const before = JSON.stringify(project), sequence = currentSequence++, requestFile = join(context.directory, 'request-' + sequence + '.json');
  await writeFile(requestFile, JSON.stringify(project, null, 2) + '\n', { flag: 'wx' }); context.files.push(await meta(requestFile));
  const input = JSON.parse(await readFile(requestFile, 'utf8')) as AIMuseProject; validateProjectIntegrity(input);
  const destination = join(context.directory, 'current-' + sequence + '.wav'), result = await renderProjectToWav({ project: input, destination, startTick, endTick, analysisOnly });
  expect(JSON.stringify(project)).toBe(before); expect(JSON.stringify(input)).toBe(before);
  const output = analysisOnly ? undefined : await meta(destination); if (output) context.files.push(output);
  context.observations.push({ request: { projectFile: await meta(requestFile), startTick, endTick, analysisOnly }, output, result, inputUnchanged: true });
  return { result, bytes: output ? await readFile(destination) : undefined, data: output ? decodeWav(await readFile(destination)).data : undefined };
}
function gainLane(project: AIMuseProject, deviceId: string, zoneId: string | null, values: [number, number, ('hold' | 'linear' | 'bezier')?, number?][]) {
  const device = project.devices[deviceId], track = project.tracks[device.trackId];
  const points = values.map(([tick, value, curve, tension]) => ({ ...entityBase('point'), tick, value, curve: curve ?? 'hold', ...(tension === undefined ? {} : { tension }) }));
  const lane: AutomationLane = { ...entityBase('lane'), trackId: track.id, target: { kind: 'device', deviceId, parameterId: 'gain', ...(zoneId === null ? {} : { samplerZoneId: zoneId }) }, points: Object.fromEntries(points.map(point => [point.id, point])), pointOrder: points.map(point => point.id), armed: false, visible: false };
  project.automationLanes[lane.id] = lane; track.automationLaneIds.push(lane.id); validateProjectIntegrity(project); return lane;
}
function clearLanes(project: AIMuseProject) { project.automationLanes = {}; for (const track of Object.values(project.tracks)) track.automationLaneIds = []; }
async function simple(context: CaseContext) {
  const h = await fixture(context, 'opted'), p = h.project, device = p.devices[h.deviceId], clip = Object.values(p.clips)[0] as MidiClip, first = clip.notes[clip.noteOrder[0]];
  clearLanes(p); device.parameters.gain.value = 0; device.parameters.attack.value = 0; device.parameters.release.value = 0;
  device.sampler!.keyZones = device.sampler!.keyZones!.map(zone => ({ ...zone, gainDb: 0, tuneSemitones: 0, sourceStartSample: 0, sourceDurationSamples: 1024, reverse: false, loopEnabled: true, loopCrossfadeSamples: 0, envelope: { attackSeconds: 0, releaseSeconds: 0 } }));
  Object.assign(clip, { gainDb: 0, loopEnabled: false, controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] }); delete clip.loopLengthTicks;
  Object.assign(first, { velocity: 1, pitch: 60, startTick: 0, durationTicks: 240 }); clip.notes = { [first.id]: first }; clip.noteOrder = [first.id];
  validateProjectIntegrity(p); return { ...h, device, clip, note: first };
}
async function verifySources(sourceFiles: FileMeta[]) { for (const source of sourceFiles) expect(await meta(source.path)).toEqual(source); }
async function exactParent(context: CaseContext, title: string) {
  const closureFile = process.env.AIMUSE_ZONE_GAIN_PARENT_CLOSURE!, expectedHash = process.env.AIMUSE_ZONE_GAIN_PARENT_SHA!;
  expect((await meta(closureFile)).sha256).toBe(expectedHash);
  const closure = JSON.parse(await readFile(closureFile, 'utf8')) as { profileFiles: FileMeta[]; outputs: FileMeta[] };
  const parentRoot = join(dirname(closureFile), 'parent01'), profilePath = join(parentRoot, 'parent-gain-' + key(title) + '.json');
  const checked = async (item: FileMeta) => { const route = relative(parentRoot, item.path); expect(route.startsWith('..')).toBe(false); expect(route.startsWith('/')).toBe(false); expect(closure.outputs.some(row => row.path === item.path && row.bytes === item.bytes && row.sha256 === item.sha256)).toBe(true); expect(await meta(item.path)).toEqual(item); };
  const profileMeta = closure.profileFiles.find(item => item.path === profilePath)!; expect(profileMeta).toBeDefined(); await checked(profileMeta);
  const profile = JSON.parse(await readFile(profilePath, 'utf8')) as { observations: { request: { projectFile: FileMeta; endTick: number; analysisOnly: boolean }; sourceFiles: FileMeta[]; output?: FileMeta; result: Awaited<ReturnType<typeof renderProjectToWav>>; cacheVersion: string }[] };
  const parent = profile.observations[0]; await checked(parent.request.projectFile); for (const file of parent.sourceFiles) await checked(file); if (!parent.request.analysisOnly) { expect(typeof parent.output?.path).toBe('string'); await checked(parent.output!); }
  const project = JSON.parse(await readFile(parent.request.projectFile.path, 'utf8')) as AIMuseProject, result = await currentRender(context, project, 0, parent.request.endTick, parent.request.analysisOnly);
  expect(result.result.durationSamples).toBe(parent.result.durationSamples); expect(result.result.warnings).toEqual(parent.result.warnings);
  if (parent.request.analysisOnly) expect(result.result.analysis).toEqual(parent.result.analysis); else expect(result.bytes).toEqual(await readFile(parent.output!.path));
  await verifySources(parent.sourceFiles); context.observations.push({ exactParentProfile: profileMeta, exactParentOutput: parent.output, parentCacheVersion: parent.cacheVersion, currentCacheVersion: RENDER_CACHE_VERSION, exactBytesOrAnalysis: true, qualification: 'Same frozen serialized parent project/source inputs; parent output read once as reference, never rerendered.' });
}

if (!parentStage) {
  if (process.env.AIMUSE_ZONE_GAIN_PARENT_CLOSURE) {
    check("current exact parent base global gain and envelope", context => exactParent(context, "parent capture base with shared gain and envelope"));
    check("current exact parent static zone region reverse overlap and envelope", context => exactParent(context, "parent capture static zone region reverse overlap and envelope"));
    check("current exact parent opt-in metadata with global gain", context => exactParent(context, "parent capture explicit opt-in metadata with global gain"));
    check("current exact parent Drum Rack shared sample voice", context => exactParent(context, "parent capture Drum Rack layer through the shared sample voice"));
    check("current exact parent complete analysis", context => exactParent(context, "parent capture complete analysis for an opted-in legacy mix"));
  }
  check("current constant scoped zone level equals the exact static voice contribution", async context => {
    const h = await simple(context); h.device.sampler!.keyZones![0].gainDb = -18; const reference = await currentRender(context, h.project);
  gainLane(h.project, h.deviceId, 'zone_a', [[0, 0.5]]); const actual = await currentRender(context, h.project); expect(actual.bytes).toEqual(reference.bytes); await verifySources(h.sourceFiles);
  });
  check("current zone level uses static pre-first fallback then replaces only that contribution", async context => {
    const h = await simple(context); h.device.sampler!.keyZones![0].gainDb = -6; const reference = await currentRender(context, h.project);
  gainLane(h.project, h.deviceId, 'zone_a', [[8, 1], [16, 0.5]]); const actual = await currentRender(context, h.project);
  for (let channel = 0; channel < 2; channel++) {
    expect(actual.data![channel].slice(0, 200)).toEqual(reference.data![channel].slice(0, 200));
    let error = 0; for (let frame = 200; frame < actual.data![channel].length; frame++) { const ratio = frame < 400 ? 10 ** (18 / 20) : 10 ** (-12 / 20); error = Math.max(error, Math.abs(actual.data![channel][frame] - reference.data![channel][frame] * ratio)); } expect(error).toBeLessThan(1e-6);
  }
  context.observations.push({ oracle: 'Static -6dB before tick8; +12dB at8 and -18dB at16 replace zone level, not multiply another stored zone level.' }); await verifySources(h.sourceFiles);
  });
  check("current shared and zone gain add independently with the clip contribution", async context => {
    const h = await simple(context); h.clip.gainDb = -2; h.device.parameters.gain.value = -3; h.device.sampler!.keyZones![0].gainDb = -18;
  const reference = await currentRender(context, h.project); h.device.parameters.gain.value = 0; h.device.sampler!.keyZones![0].gainDb = 0;
  gainLane(h.project, h.deviceId, null, [[0, 0.75]]); gainLane(h.project, h.deviceId, 'zone_a', [[0, 0.5]]); const actual = await currentRender(context, h.project);
  expect(actual.bytes).toEqual(reference.bytes); context.observations.push({ oracleDb: { clip: -2, global: -3, zone: -18, sum: -23 } }); await verifySources(h.sourceFiles);
  });
  check("current distinct zones and base gaps retain source ownership after descriptor reorder", async context => {
    const h = await simple(context), second = { ...h.note, ...entityBase('note'), pitch: 61 }, gap = { ...h.note, ...entityBase('note'), pitch: 62 }; h.clip.notes[second.id] = second; h.clip.notes[gap.id] = gap; h.clip.noteOrder.push(second.id, gap.id);
  h.device.sampler!.keyZones![0].gainDb = -48; h.device.sampler!.keyZones![1].gainDb = 12; const reference = await currentRender(context, h.project);
  h.device.sampler!.keyZones![0].gainDb = 0; h.device.sampler!.keyZones![1].gainDb = 0; gainLane(h.project, h.deviceId, 'zone_a', [[0, 0]]); gainLane(h.project, h.deviceId, 'zone_b', [[0, 1]]);
  const actual = await currentRender(context, h.project); expect(actual.bytes).toEqual(reference.bytes); h.device.sampler!.keyZones!.reverse(); const reordered = await currentRender(context, h.project); expect(reordered.bytes).toEqual(actual.bytes);
  context.observations.push({ sourceSelection: 'Authored60->zone_a,61->zone_b,62->base; reorder changes input but never maps by row.', distinctRequests: 3 }); await verifySources(h.sourceFiles);
  });
  check("current velocity source selection stays at note-on through bend and controllers", async context => {
    const h = await simple(context), zones = h.device.sampler!.keyZones!; Object.assign(zones[0], { lowerVelocity: 0, upperVelocity: 0.5, gainDb: 12 }); Object.assign(zones[1], { rootNote: 60, lowerKey: 60, upperKey: 60, lowerVelocity: 0.5, upperVelocity: 1, gainDb: -48 });
  h.note.velocity = 0.4; const next = { ...h.note, ...entityBase('note'), startTick: 40, velocity: 0.75 }; h.clip.notes[next.id] = next; h.clip.noteOrder.push(next.id);
  const volume = { ...entityBase('cc'), tick: 8, controller: 7, value: 0.2, channel: 0 }, expression = { ...entityBase('cc'), tick: 16, controller: 11, value: 0.5, channel: 0 }, bend = { ...entityBase('bend'), tick: 24, value: 1, channel: 0 };
  h.clip.controls = { [volume.id]: volume, [expression.id]: expression }; h.clip.controlOrder = [volume.id, expression.id]; h.clip.pitchBends = { [bend.id]: bend }; h.clip.pitchBendOrder = [bend.id];
  const reference = await currentRender(context, h.project); zones[0].gainDb = 0; zones[1].gainDb = 0; gainLane(h.project, h.deviceId, 'zone_a', [[0, 1]]); gainLane(h.project, h.deviceId, 'zone_b', [[0, 0]]);
  const actual = await currentRender(context, h.project); expect(actual.bytes).toEqual(reference.bytes); context.observations.push({ sourceSelection: 'Stored key/velocity selects the source once; later CC7/CC11 and bend change playback without reselecting by level.' }); await verifySources(h.sourceFiles);
  });
  check("current zone curves tempo and clip cycles retain exact preroll crop samples", async context => {
    const h = await simple(context); h.clip.loopEnabled = true; h.clip.loopLengthTicks = 120; h.project.tempoEvents[h.project.tempoOrder[0]].curve = 'linear'; const last = { ...entityBase('tempo'), tick: 960, bpm: 240, curve: 'step' as const }; h.project.tempoEvents[last.id] = last; h.project.tempoOrder.push(last.id);
  gainLane(h.project, h.deviceId, 'zone_a', [[20, 0.5, 'linear'], [80, 1, 'bezier', -1], [160, 0.75]]);
  const full = await currentRender(context, h.project), crop = await currentRender(context, h.project, 40, 160), start = ticksToSamples(h.project, 40), end = ticksToSamples(h.project, 160);
  for (let channel = 0; channel < 2; channel++) expect(crop.data![channel]).toEqual(full.data![channel].slice(start, end)); expect(full.data!.some(channel => channel.some(sample => sample !== 0))).toBe(true); context.observations.push({ absoluteProjectTickCurves: true, start, end }); await verifySources(h.sourceFiles);
  });
  check("current invalid scoped identity refuses before source reads and preserves destination bytes", async context => {
    const h = await simple(context), l = gainLane(h.project, h.deviceId, 'zone_a', [[0, 0.5]]); Object.assign(l.target, { samplerZoneId: 'zone_missing' });
  const destination = join(context.directory, 'retained.wav'), sentinel = Buffer.from('retained destination bytes'), raw = join(context.directory, 'controlled-invalid-project.json'); await writeFile(destination, sentinel, { flag: 'wx' }); await writeFile(raw, JSON.stringify(h.project, null, 2) + '\n', { flag: 'wx' }); context.files.push(await meta(raw));
  const before = JSON.stringify(h.project), spy = vi.spyOn(wavSource, 'readRenderWav');
  try { await expect(renderProjectToWav({ project: h.project, destination, endTick: 240 })).rejects.toThrow(/Sampler zone automation identity/); expect(spy).not.toHaveBeenCalled(); }
  finally { spy.mockRestore(); }
  expect(await readFile(destination)).toEqual(sentinel); expect(JSON.stringify(h.project)).toBe(before); const marker = await meta(destination); context.files.push(marker); context.observations.push({ role: 'destination sentinel, not valid WAV media', marker, invalidRawInput: await meta(raw), zeroSourceReaderCalls: true }); await verifySources(h.sourceFiles);
  });
  check("current direct voice rejects malformed zone opt-in before writing PCM", async context => {
    const h = await simple(context), project = structuredClone(h.project), device = project.devices[h.deviceId]; delete device.sampler!.keyZones;
  const source = decodeWav(await readFile(h.sourceFiles[0].path)), data: [Float32Array, Float32Array] = [new Float32Array(64), new Float32Array(64)];
  expect(() => renderSamplerClip(project, project.clips[h.clip.id] as MidiClip, data, device, source, () => 1, undefined, undefined, { automation: { id: '', gain: true } })).toThrow(/invalid zone gain automation identity/); expect(data.every(channel => channel.every(sample => sample === 0))).toBe(true); context.observations.push({ controlledDirectVoiceInvalidOptIn: true, pcm: data.map(channel => Array.from(channel)) }); await verifySources(h.sourceFiles);
  });
}
