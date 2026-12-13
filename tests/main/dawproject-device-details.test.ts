import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync, strFromU8 } from 'fflate';
import { describe, expect, it } from 'vitest';
import { createProject, createTrack, entityBase, validateProjectIntegrity, type AIMuseProject, type Device } from '@aimuse/core';
import { dawProjectXml } from '../../src/main/dawproject-xml';
import { writeDawProject } from '../../src/main/dawproject-archive';

function add(project: AIMuseProject, format: Device['format'], extra: Partial<Device> = {}) {
  const track = project.tracks[project.trackOrder[0]];
  const device: Device = { ...entityBase('device'), trackId: track.id, format, name: `${format} device`, bypassed: true, degraded: format === 'missing', latencySamples: 0, parameters: {}, ...extra };
  project.devices[device.id] = device; track.deviceIds.push(device.id); return device;
}
const parameters = { 'named & parameter': { id: 'named & parameter', name: 'Drive <amount>', value: 7.25, defaultValue: 0, min: -12, max: 24, unit: 'custom unit', automatable: false } };

describe('DAWproject retained device details', () => {
  it('retains complete built-in and missing device records without pretending to port their processing', () => {
    const project = createProject('song'); const builtin = add(project, 'builtin', { builtinKind: 'utility', parameters: structuredClone(parameters), presetName: 'Saved utility', latencySamples: 128 });
    const missing = add(project, 'missing', { pluginId: 'unavailable', pluginVersion: '1.2', pluginHash: 'f'.repeat(64), vendor: 'Absent vendor', parameters: structuredClone(parameters) });
    validateProjectIntegrity(project); const before = structuredClone(project); const result = dawProjectXml(project);
    for (const device of [builtin, missing]) {
      expect(result.omissions).toContainEqual(expect.objectContaining({ kind: 'device', sourceId: device.id, data: device }));
      expect(result.fallbacks.some(message => message.includes(device.name) && message.includes('complete original device'))).toBe(true);
    }
    expect(result.xml).not.toMatch(/<(?:BuiltinDevice|Vst3Plugin|ClapPlugin)/); expect(project).toEqual(before);
    const record = result.omissions.find(entry => entry.sourceId === builtin.id)!.data as Device; record.parameters['named & parameter'].value = 0; expect(builtin.parameters['named & parameter'].value).toBe(7.25);
  });

  it.each(['clap', 'vst3'] as const)('maps escaped %s vendor/version while retaining complete unmapped parameter and metadata fields', format => {
    const project = createProject('song'); const device = add(project, format, { pluginId: 'id<&"', vendor: 'Vendor & <雪>', pluginVersion: '2.0 "beta"', pluginHash: 'a'.repeat(64), presetName: 'Preset', latencySamples: 64, parameters: structuredClone(parameters) });
    validateProjectIntegrity(project); const before = structuredClone(project); const result = dawProjectXml(project);
    expect(result.xml).toContain('deviceVendor="Vendor &amp; &lt;雪&gt;"'); expect(result.xml).toContain('pluginVersion="2.0 &quot;beta&quot;"'); expect(result.xml).toContain('deviceID="id&lt;&amp;&quot;"');
    expect(result.xml).toContain('<Parameters/><Enabled value="false"'); expect(result.xml).not.toContain('<RealParameter');
    expect(result.omissions).toContainEqual(expect.objectContaining({ kind: 'device-details', sourceId: device.id, data: device })); expect(project).toEqual(before);
    const record = result.omissions.find(entry => entry.sourceId === device.id)!.data as Device; record.parameters['named & parameter'].value = 0; expect(device.parameters['named & parameter'].value).toBe(7.25);
  });

  it('does not add a details omission for fully represented empty external descriptors', () => {
    const project = createProject('song'); add(project, 'clap', { pluginId: 'empty', vendor: '', pluginVersion: '' }); add(project, 'vst3', { pluginId: 'absent optional fields' });
    const result = dawProjectXml(project); expect(result.omissions.filter(entry => entry.kind.startsWith('device'))).toEqual([]);
    expect(result.xml.match(/deviceVendor=/g)).toHaveLength(1); expect(result.xml.match(/pluginVersion=/g)).toHaveLength(1); expect(result.xml).not.toContain('undefined');
  });

  it('retains specialized SoundFont, Sampler and Drum Rack descriptors alongside existing specific omissions', () => {
    const project = createProject('song'); const soundfont = add(project, 'builtin', { builtinKind: 'soundfont', soundfont: { source: 'generaluser-gs-2.0.3', bank: 128, program: 0 } });
    const sampler = add(project, 'builtin', { builtinKind: 'sampler', sampler: { assetId: 'sample', rootNote: 48, sourceStartSample: 10, sourceDurationSamples: 100, reverse: true, loopEnabled: true } });
    const rack = add(project, 'builtin', { builtinKind: 'drum-rack', drumRack: { pads: [{ note: 36, assetId: 'sample', gainDb: -6 }] } });
    project.assets.sample = { ...entityBase('asset'), id: 'sample', kind: 'audio', name: 'Unavailable unused.wav', mimeType: 'audio/wav', sha256: 'b'.repeat(64), byteLength: 244, storage: 'linked', externalPath: '/private/unavailable-device-source.wav', sampleRate: 48000, channels: 1, durationSamples: 100, source: 'import' };
    validateProjectIntegrity(project); const result = dawProjectXml(project);
    for (const device of [soundfont, sampler, rack]) expect(result.omissions).toContainEqual(expect.objectContaining({ kind: 'device', sourceId: device.id, data: device }));
    expect(result.omissions.find(entry => entry.kind === 'sampler-instrument')?.data).toMatchObject({ sampler: sampler.sampler }); expect(result.omissions.find(entry => entry.kind === 'drum-rack-instrument')?.data).toMatchObject({ drumRack: rack.drumRack });
    expect(JSON.stringify(result)).not.toContain('/private/unavailable-device-source.wav'); expect(result.xml).not.toContain('<File ');
  });

  it('preserves native external chain order and complete nested device records in the actual archive', async () => {
    const project = createProject('song'); const first = add(project, 'clap', { pluginId: 'first', parameters: structuredClone(parameters) }); const skipped = add(project, 'builtin', { builtinKind: 'utility', parameters: structuredClone(parameters) }); const last = add(project, 'vst3', { pluginId: 'last', vendor: 'Last vendor', pluginVersion: '3' });
    const track = project.tracks[project.trackOrder[0]]; const folder = createTrack('folder', 'Collapsed', '#fff'); folder.childTrackIds = [track.id]; folder.collapsed = true; track.parentId = folder.id; project.tracks[folder.id] = folder; project.trackOrder = [folder.id, ...project.trackOrder.slice(1)];
    validateProjectIntegrity(project); const before = structuredClone(project); const root = await mkdtemp(join(tmpdir(), 'aimuse-daw-device-details-'));
    try {
      const destination = join(root, 'devices.dawproject'); await writeDawProject(project, destination, () => undefined); const members = unzipSync(await readFile(destination)); const xml = strFromU8(members['project.xml']); const report = JSON.parse(strFromU8(members['fallback-report.json']));
      expect(xml.indexOf('deviceID="first"')).toBeLessThan(xml.indexOf('deviceID="last"')); expect(xml).toContain('deviceVendor="Last vendor" pluginVersion="3"');
      expect(report.omissions).toContainEqual(expect.objectContaining({ kind: 'device-details', sourceId: first.id, data: first })); expect(report.omissions).toContainEqual(expect.objectContaining({ kind: 'device', sourceId: skipped.id, data: skipped })); expect(report.omissions.find((entry: { sourceId: string }) => entry.sourceId === last.id)).toBeUndefined(); expect(project).toEqual(before);
    } finally { await rm(root, { recursive: true, force: true }); }
  });
});
