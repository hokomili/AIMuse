import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import { applyProjectTransaction, createProject, createTrack, entityBase, validateProjectIntegrity, type AudioClip, type MediaAsset, type WavCuePoint } from '@aimuse/core';
import { dawProjectXml } from '../../src/main/dawproject-xml';
import { writeDawProject } from '../../src/main/dawproject-archive';
import { dawAudioPath } from '../../src/main/dawproject-paths';
import { encodeFloat32Wav } from '../../src/main/wav';
import { inspectWav } from '../../src/main/wav-inspection';
import { captureSourceCueEdit, sourceCueEdit } from '../../src/renderer/source-cue-edits';
import { makeBuiltinDevice } from '../../src/renderer/editor-helpers';

interface SourceCueRecord { assetId: string; archivePath: string; sha256: string; byteLength: number; mimeType: string; durationSamples: number; sampleRate?: number; sampleCues: WavCuePoint[] }
describe('DAWproject project source cue retention', () => {
  let root: string;
  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'aimuse-daw-source-cues-')); });
  afterEach(async () => { await rm(root, { recursive: true, force: true }); });
  async function fixture() {
    const project = createProject('song', 'Project source cues'); const track = project.tracks[project.trackOrder[0]]; track.kind = 'audio';
    const points = [{ id: 7, frame: 12, label: 'Tail é' }, { id: 0, frame: 0, label: 'Attack' }, { id: 0xffff_ffff, frame: 8 }];
    const bytes = encodeFloat32Wav([Float32Array.from({ length: 16 }, (_, i) => i / 32)], 48000, false, undefined, points); const source = join(root, 'private-source.wav'); await writeFile(source, bytes);
    const asset: MediaAsset = { ...entityBase('asset'), kind: 'audio', name: 'Source & cues.wav', mimeType: 'audio/wav', sha256: createHash('sha256').update(bytes).digest('hex').toUpperCase(), byteLength: bytes.length, storage: 'linked', externalPath: source, sampleRate: 48000, channels: 1, durationSamples: 16, sampleCues: points, source: 'import' };
    project.assets[asset.id] = asset;
    const clip: AudioClip = { ...entityBase('clip'), kind: 'audio', name: 'Source region', trackId: track.id, color: track.color, assetId: asset.id, startTick: 0, durationTicks: 960, sourceStartSample: 0, sourceDurationSamples: 16, transposeSemitones: 0, stretchMode: 'repitch', reverse: false, muted: false, gainDb: 0, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, warpMarkers: [] };
    project.clips[clip.id] = clip; track.clipIds = [clip.id]; validateProjectIntegrity(project); return { project, track, asset, clip, bytes, source, points };
  }
  const records = (project: ReturnType<typeof createProject>) => dawProjectXml(project).omissions.filter(entry => entry.kind === 'source-cues');
  const descriptor = (asset: MediaAsset) => ({ assetId: asset.id, archivePath: dawAudioPath(asset), sha256: asset.sha256, byteLength: asset.byteLength, mimeType: asset.mimeType, durationSamples: asset.durationSamples, ...(asset.sampleRate !== undefined ? { sampleRate: asset.sampleRate } : {}), sampleCues: asset.sampleCues });
  it('retains one detached complete descriptor per source asset shared by clips without changing XML, source data or project state', async () => {
    const f = await fixture(); const second = { ...f.clip, id: 'clip_second_source', startTick: 1920, sourceStartSample: 8, sourceDurationSamples: 8 }; f.project.clips[second.id] = second; f.track.clipIds.push(second.id); const before = structuredClone(f.project); const generated = dawProjectXml(f.project); const retained = generated.omissions.filter(entry => entry.kind === 'source-cues');
    expect(retained).toHaveLength(1); expect(retained[0]).toEqual({ kind: 'source-cues', sourceId: f.asset.id, description: expect.stringContaining('current project cue metadata'), data: descriptor(f.asset) }); expect(generated.fallbacks).toContain(retained[0].description); expect(generated.xml).not.toContain('<Markers');
    const withoutCues = structuredClone(f.project); delete withoutCues.assets[f.asset.id].sampleCues; expect(generated.xml).toBe(dawProjectXml(withoutCues).xml); expect(f.project).toEqual(before);
    (retained[0].data as SourceCueRecord).sampleCues[0].frame = 1; expect(f.asset.sampleCues![0].frame).toBe(12); expect(JSON.stringify(retained)).not.toContain(f.source); expect(JSON.stringify(retained)).not.toContain('externalPath');
  });
  it('does not add records for ordinary audio, unused library cues or omitted instrument-only sources', async () => {
    const f = await fixture(); const unused = { ...f.asset, id: 'asset_unused_cues', name: 'Unavailable library source', externalPath: '/fixture/unavailable-library.wav' }; f.project.assets[unused.id] = unused; delete f.asset.sampleCues;
    const instrument = createTrack('instrument', 'Omitted Sampler', '#8b5cf6'); const sampler = makeBuiltinDevice(instrument.id, 'sampler'); sampler.sampler = { assetId: unused.id, rootNote: 60 }; f.project.devices[sampler.id] = sampler; instrument.deviceIds.push(sampler.id); f.project.tracks[instrument.id] = instrument; f.project.trackOrder.unshift(instrument.id); validateProjectIntegrity(f.project);
    expect(records(f.project)).toEqual([]); const generated = dawProjectXml(f.project); expect(generated.omissions.some(entry => entry.kind === 'device' && entry.sourceId === sampler.id)).toBe(true); expect(generated.xml.match(/<File\b/g)).toHaveLength(1); expect(JSON.stringify(generated)).not.toContain(unused.externalPath);
  });
  it('visits collapsed descendants and retains original point order, maximum ID and full supported labels', async () => {
    const f = await fixture(); f.asset.sampleCues![0].label = 'L'.repeat(500); const folder = createTrack('folder', 'Collapsed source', '#22d3ee'); folder.collapsed = true; folder.childTrackIds = [f.track.id]; f.track.parentId = folder.id; f.project.tracks[folder.id] = folder; f.project.trackOrder = [folder.id, ...f.project.trackOrder.filter(id => id !== f.track.id)]; validateProjectIntegrity(f.project);
    const retained = records(f.project); expect(retained).toHaveLength(1); expect(retained[0].data).toEqual(descriptor(f.asset)); expect((retained[0].data as SourceCueRecord).sampleCues.map(point => point.id)).toEqual([7, 0, 0xffff_ffff]);
  });
  it('retains separate asset descriptors even when identical original bytes share one content-addressed archive member', async () => {
    const f = await fixture(); const alias = { ...f.asset, id: 'asset_byte_alias', sampleCues: [{ id: 0, frame: 3, label: 'Alias cue' }] }; f.project.assets[alias.id] = alias; const clip = { ...f.clip, id: 'clip_alias_source', assetId: alias.id, startTick: 1920 }; f.project.clips[clip.id] = clip; f.track.clipIds.push(clip.id); validateProjectIntegrity(f.project);
    const retained = records(f.project); expect(retained.map(entry => entry.sourceId)).toEqual([f.asset.id, alias.id]); expect(retained.map(entry => entry.data)).toEqual([descriptor(f.asset), descriptor(alias)]); expect((retained[0].data as SourceCueRecord).archivePath).toBe((retained[1].data as SourceCueRecord).archivePath);
  });
  it('retains edited project cue metadata in the actual archive while streaming exact original WAV cues and unchanged clip XML', async () => {
    const f = await fixture(); const originalXml = dawProjectXml(f.project).xml; const edit = sourceCueEdit(f.project, captureSourceCueEdit(f.project, f.asset.id, 0), 'Départ', '3')!; const changed = applyProjectTransaction(f.project, edit).project; const before = structuredClone(changed); const destination = join(root, 'cues.dawproject'); let streams = 0;
    const result = await writeDawProject(changed, destination, id => id === f.asset.id ? f.source : undefined, path => { streams++; return createReadStream(path); }); const members = unzipSync(await readFile(destination)); const report = JSON.parse(strFromU8(members['fallback-report.json']));
    expect(streams).toBe(1); expect(Buffer.from(members[dawAudioPath(f.asset)])).toEqual(f.bytes); expect(inspectWav(Buffer.from(members[dawAudioPath(f.asset)])).sampleCues).toEqual(f.points); expect(strFromU8(members['project.xml'])).toBe(originalXml);
    expect(report.omissions).toContainEqual({ kind: 'source-cues', sourceId: f.asset.id, description: expect.stringContaining('current project cue metadata'), data: descriptor(changed.assets[f.asset.id]) }); expect(result.fallbackReport).toContain('current project cue metadata'); expect(report.warnings).toEqual(dawProjectXml(changed).fallbacks); expect(result.fallbackReport).toBe(report.warnings.join('\n')); expect(report.omissions[0].data.sampleCues[1]).toEqual({ id: 0, frame: 3, label: 'Départ' });
    expect(changed).toEqual(before); expect(await readFile(f.source)).toEqual(f.bytes); expect(JSON.stringify(report.omissions)).not.toContain(f.source); expect(Object.keys(members)).toEqual(expect.arrayContaining(['project.xml', 'metadata.xml', 'fallback-report.json', dawAudioPath(f.asset)]));
  });
  it('preserves absent recorded sample rate instead of inventing timing metadata and retains the existing missing-source destination guard', async () => {
    const f = await fixture(); delete f.asset.sampleRate; validateProjectIntegrity(f.project); const retained = records(f.project); expect(retained).toHaveLength(1); expect(retained[0].data).toEqual(descriptor(f.asset)); expect(retained[0].data).not.toHaveProperty('sampleRate'); const destination = join(root, 'preserved.dawproject'); const prior = Buffer.from('existing destination'); await writeFile(destination, prior);
    await expect(writeDawProject(f.project, destination, () => undefined)).rejects.toThrow(/source is unavailable/); expect(await readFile(destination)).toEqual(prior);
  });
});
