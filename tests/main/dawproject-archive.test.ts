import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import { createProject, createTrack, entityBase, normalizeTrackAutomationValue, validateProjectIntegrity, type AudioClip, type MediaAsset, type AutomationLane } from '@aimuse/core';
import { writeDawProject } from '../../src/main/dawproject-archive';

describe('DAWproject archive integrity', () => {
  let root: string;
  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'aimuse-daw-archive-')); });
  afterEach(async () => { await rm(root, { recursive: true, force: true }); });

  async function fixture() {
    const project = createProject('song'); const track = project.tracks[project.trackOrder[0]];
    const payload = Buffer.from('original audio payload'); const sourcePath = join(root, 'source.wav');
    await writeFile(sourcePath, payload);
    const asset: MediaAsset = { ...entityBase('asset'), kind: 'audio', name: 'Original.WAV', mimeType: 'audio/wav', sha256: createHash('sha256').update(payload).digest('hex').toUpperCase(), byteLength: payload.length, storage: 'linked', externalPath: sourcePath, sampleRate: 48000, channels: 2, durationSamples: 48000, source: 'import' };
    const clip: AudioClip = { ...entityBase('clip'), kind: 'audio', trackId: track.id, assetId: asset.id, name: 'Audio', color: track.color, startTick: 0, durationTicks: 960, muted: false, gainDb: 0, fadeIn: { durationTicks: 0, curve: 'equal-power' }, fadeOut: { durationTicks: 0, curve: 'equal-power' }, loopEnabled: false, sourceStartSample: 0, sourceDurationSamples: 48000, transposeSemitones: 0, stretchMode: 'repitch', reverse: false, warpMarkers: [] };
    project.assets[asset.id] = asset; project.clips[clip.id] = clip; track.clipIds.push(clip.id);
    return { project, track, asset, payload, sourcePath, destination: join(root, 'export.dawproject') };
  }

  function nested(project: ReturnType<typeof createProject>, track: ReturnType<typeof createTrack>) {
    track.kind = 'audio';
    const outer = createTrack('folder', 'Collapsed outer', '#fff'); const inner = createTrack('folder', 'Collapsed inner', '#fff'); outer.collapsed = true; inner.collapsed = true;
    inner.parentId = outer.id; outer.childTrackIds = [inner.id]; track.parentId = inner.id; inner.childTrackIds = [track.id];
    project.tracks[outer.id] = outer; project.tracks[inner.id] = inner; project.trackOrder = [outer.id, ...project.trackOrder.filter(id => id !== track.id)];
  }

  it('exports nested audio, passive state and active mixer automation with only unsupported lanes in the report', async () => {
    const { project, track, asset, sourcePath, payload, destination } = await fixture(); nested(project, track);
    const stateBytes = Buffer.from('nested passive state'); const statePath = join(root, 'nested.state'); await writeFile(statePath, stateBytes);
    const state: MediaAsset = { ...entityBase('asset'), kind: 'plugin-state', name: 'Nested state', mimeType: 'application/octet-stream', sha256: createHash('sha256').update(stateBytes).digest('hex'), byteLength: stateBytes.length, storage: 'linked', externalPath: statePath, source: 'import' };
    project.assets[state.id] = state;
    const device = { ...entityBase('device'), trackId: track.id, format: 'vst3' as const, pluginId: 'nested-passive', name: 'Nested passive', bypassed: false, degraded: false, latencySamples: 0, parameters: {}, stateAssetId: state.id };
    project.devices[device.id] = device; track.deviceIds.push(device.id);
    for (const parameter of ['gainDb', 'pan'] as const) {
      const point = { ...entityBase('point'), tick: 960, value: normalizeTrackAutomationValue(parameter, parameter === 'gainDb' ? -12 : 1), curve: 'hold' as const };
      const lane: AutomationLane = { ...entityBase('lane'), trackId: track.id, target: { kind: 'track', parameter }, points: { [point.id]: point }, pointOrder: [point.id], visible: false, armed: false };
      project.automationLanes[lane.id] = lane; track.automationLaneIds.push(lane.id);
    }
    const bypassed: AutomationLane = { ...entityBase('lane'), trackId: track.id, target: { kind: 'device', deviceId: device.id, parameterId: 'gain' }, points: {}, pointOrder: [], visible: true, armed: false, bypassed: true };
    project.automationLanes[bypassed.id] = bypassed; track.automationLaneIds.push(bypassed.id);
    validateProjectIntegrity(project); const before = structuredClone(project);
    await writeDawProject(project, destination, id => id === asset.id ? sourcePath : id === state.id ? statePath : undefined);
    const members = unzipSync(await readFile(destination)); const xml = strFromU8(members['project.xml']); const report = JSON.parse(strFromU8(members['fallback-report.json']));
    expect(xml).toContain('<Audio '); expect(xml).toContain('Nested passive'); expect(xml.match(/<Points /g)).toHaveLength(2);
    const audio = xml.match(/<File path="([^"]+)"/)![1]; const stateMember = xml.match(/<State path="([^"]+)"/)![1];
    expect(Buffer.from(members[audio])).toEqual(payload); expect(Buffer.from(members[stateMember])).toEqual(stateBytes);
    expect(report.omissions.filter((entry: { kind: string }) => entry.kind === 'automation')).toEqual([expect.objectContaining({ sourceId: bypassed.id, data: bypassed })]);
    expect(project).toEqual(before);
  });

  it('rejects changed nested audio before replacing an existing destination', async () => {
    const { project, track, sourcePath, destination } = await fixture(); nested(project, track); validateProjectIntegrity(project);
    const previous = Buffer.from('retained export'); await writeFile(destination, previous); await writeFile(sourcePath, 'changed nested source');
    await expect(writeDawProject(project, destination, () => sourcePath)).rejects.toThrow(/media changed/);
    expect(await readFile(destination)).toEqual(previous); expect((await readdir(root)).sort()).toEqual(['export.dawproject', 'source.wav']);
  });

  it.each(['same length', 'shorter', 'longer', 'read failure'] as const)('rejects a late payload change (%s), closes its source and preserves the previous destination', async mode => {
    const { project, payload, sourcePath, destination } = await fixture();
    const previous = Buffer.from('previous destination'); await writeFile(destination, previous);
    let input: Readable | undefined;
    const reader = () => {
      input = Readable.from((async function* () {
        yield payload.subarray(0, 4);
        if (mode === 'read failure') throw new Error('injected source read failure');
        if (mode === 'same length') yield Buffer.alloc(payload.length - 4, 120);
        if (mode === 'longer') yield payload;
      })());
      return input;
    };
    await expect(writeDawProject(project, destination, () => sourcePath, reader)).rejects.toThrow(mode === 'read failure' ? /injected source read failure/ : /payload changed while archiving/);
    expect(input?.destroyed).toBe(true);
    expect(await readFile(destination)).toEqual(previous);
    expect((await readdir(root)).sort()).toEqual(['export.dawproject', 'source.wav']);
  });

  it('cleans the temporary archive if opening a source fails after validation', async () => {
    const { project, sourcePath, destination } = await fixture();
    await expect(writeDawProject(project, destination, () => sourcePath, () => { throw new Error('source disappeared'); })).rejects.toThrow('source disappeared');
    expect(await readdir(root)).toEqual(['source.wav']);
  });

  it('cleans the temporary archive when destination publication fails', async () => {
    const { project, sourcePath } = await fixture();
    const directory = join(root, 'existing.dawproject'); await mkdir(directory); await writeFile(join(directory, 'keep.txt'), 'retained');
    // Renaming a ZIP over the owned fixture directory must fail without removing it.
    await expect(writeDawProject(project, directory, () => sourcePath)).rejects.toThrow();
    expect((await readdir(root)).sort()).toEqual(['existing.dawproject', 'source.wav']);
    expect(await readFile(join(directory, 'keep.txt'), 'utf8')).toBe('retained');
  });

  it('includes every audio/state reference with safe distinct member names, omitting unused library files', async () => {
    const { project, track, asset, payload, sourcePath, destination } = await fixture();
    const sources = new Map([[asset.id, sourcePath]]); const statePayloads = new Map<string, Buffer>();
    for (const [index, stateId] of ['../State:<雪>\\CON', '../state:<雪>\\con'].entries()) {
      const bytes = Buffer.from(`passive state ${index}`); const path = join(root, `state-${index}.bin`); await writeFile(path, bytes);
      project.assets[stateId] = { ...entityBase('asset'), id: stateId, kind: 'plugin-state', name: `State ${index}`, mimeType: 'application/octet-stream', sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length, storage: 'linked', externalPath: path, source: 'import' };
      const device = { ...entityBase('device'), trackId: track.id, format: index ? 'vst3' as const : 'clap' as const, pluginId: `passive-${index}`, name: `Passive ${index}`, bypassed: false, degraded: false, latencySamples: 0, parameters: {}, stateAssetId: stateId };
      project.devices[device.id] = device; track.deviceIds.push(device.id); sources.set(stateId, path); statePayloads.set(`plugins/${createHash('sha256').update(stateId).digest('hex')}.state`, bytes);
    }
    project.assets.unused = { ...asset, id: 'unused', name: 'Unavailable unused.wav' };
    await writeDawProject(project, destination, id => sources.get(id));
    const members = unzipSync(await readFile(destination)); const xml = strFromU8(members['project.xml']);
    const references = [...xml.matchAll(/<(?:File|State) path="([^"]+)"/g)].map(match => match[1]);
    expect(references).toHaveLength(3); expect(new Set(references).size).toBe(3);
    expect(Object.keys(members).sort()).toEqual(['project.xml', 'metadata.xml', 'fallback-report.json', ...references].sort());
    expect(references[2]).toBe(`audio/${asset.sha256.toLowerCase()}.wav`);
    expect(Buffer.from(members[references[2]])).toEqual(payload);
    for (const [path, bytes] of statePayloads) { expect(references).toContain(path); expect(Buffer.from(members[path])).toEqual(bytes); }
    for (const path of references) expect(path).toMatch(/^(?:audio\/[a-f0-9]{64}\.wav|plugins\/[a-f0-9]{64}\.state)$/);
  });

  it.each(['missing', 'wrong type'] as const)('rejects a passive plug-in with %s state instead of emitting a dangling reference', async mode => {
    const { project, track, asset, sourcePath, destination } = await fixture();
    const stateId = mode === 'missing' ? 'unavailable' : asset.id;
    // Only the passive plug-in references this asset in the wrong-type case.
    track.clipIds = [];
    const device = { ...entityBase('device'), trackId: track.id, format: 'clap' as const, pluginId: 'passive', name: 'Passive', bypassed: false, degraded: false, latencySamples: 0, parameters: {}, stateAssetId: stateId };
    project.devices[device.id] = device; track.deviceIds.push(device.id);
    await expect(writeDawProject(project, destination, () => sourcePath)).rejects.toThrow(/missing or has the wrong type/);
    expect(await readdir(root)).toEqual(['source.wav']);
  });
});
