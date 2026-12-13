import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync, strFromU8 } from 'fflate';
import { describe, expect, it } from 'vitest';
import { createProject, createTrack, entityBase, validateProjectIntegrity, type AIMuseProject, type Send, type Track } from '@aimuse/core';
import { dawProjectXml } from '../../src/main/dawproject-xml';
import { writeDawProject } from '../../src/main/dawproject-archive';

function fixture() {
  const project = createProject('song'); const source = project.tracks[project.trackOrder[0]]; const master = Object.values(project.tracks).find(track => track.kind === 'master')!;
  const first = createTrack('aux', 'First return', '#fff'); const second = createTrack('aux', 'Second return', '#fff');
  for (const track of [first, second]) { project.tracks[track.id] = track; project.trackOrder.push(track.id); }
  return { project, source, master, first, second };
}
function send(project: AIMuseProject, source: Track, destination: Track, gainDb: number, preFader = false, enabled = true): Send {
  const result: Send = { ...entityBase('send'), sourceTrackId: source.id, destinationTrackId: destination.id, gainDb, preFader, enabled };
  project.sends[result.id] = result; return result;
}
function sends(xml: string) {
  return [...xml.matchAll(/<Send\b([^>]*)>(.*?)<\/Send>/g)].map(match => ({
    destination: match[1].match(/destination="([^"]+)"/)?.[1], type: match[1].match(/type="([^"]+)"/)?.[1],
    enabled: match[2].match(/<Enable value="([^"]+)"/)?.[1],
    value: Number(match[2].match(/<Volume[^>]*value="([^"]+)"/)?.[1]), maximum: Number(match[2].match(/<Volume[^>]*max="([^"]+)"/)?.[1]),
  }));
}
function channel(xml: string, name: string) { return xml.match(new RegExp(`name="${name}"[^>]*><Channel[^>]*\\bid="([^"]+)"`))![1]; }

describe('DAWproject portable aux send routing', () => {
  it('exports exact destination, linear level, pre/post tap and enable state without changing source records', () => {
    const { project, source, first, second } = fixture(); send(project, source, first, -6, true); send(project, source, second, 3, false, false);
    validateProjectIntegrity(project); const before = structuredClone(project); const result = dawProjectXml(project); const values = sends(result.xml);
    expect(values).toHaveLength(2); expect(values[0]).toMatchObject({ destination: channel(result.xml, first.name), type: 'pre', enabled: 'true' }); expect(values[0].value).toBeCloseTo(10 ** (-6 / 20), 12);
    expect(values[1]).toMatchObject({ destination: channel(result.xml, second.name), type: 'post', enabled: 'false' }); expect(values[1].value).toBeCloseTo(10 ** (3 / 20), 12);
    expect(result.xml.indexOf('<Sends>')).toBeLessThan(result.xml.indexOf('<Volume ', result.xml.indexOf('</Sends>'))); expect(result.omissions.find(item => item.kind === 'send-routing')).toBeUndefined(); expect(project).toEqual(before);
    const ids = [...result.xml.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]); expect(new Set(ids).size).toBe(ids.length); for (const match of result.xml.matchAll(/destination="([^"]+)"/g)) expect(ids).toContain(match[1]);
  });

  it('preserves declared gain endpoints without clipping and keeps parallel sends distinct', () => {
    const { project, source, first } = fixture(); send(project, source, first, -120); send(project, source, first, 24, true);
    const values = sends(dawProjectXml(project).xml); expect(values).toHaveLength(2); expect(values[0].value).toBeCloseTo(0.000001, 12); expect(values[1].value).toBeCloseTo(10 ** (24 / 20), 12); expect(values[1].maximum).toBeGreaterThanOrEqual(values[1].value);
  });

  it('keeps supported nested sends owned by the source channel inside native hierarchy', () => {
    const { project, source, first } = fixture(); const folder = createTrack('folder', 'Folder', '#fff'); folder.collapsed = true; folder.childTrackIds = [source.id, first.id]; source.parentId = folder.id; first.parentId = folder.id; project.tracks[folder.id] = folder;
    project.trackOrder = [folder.id, ...project.trackOrder.filter(id => !folder.childTrackIds.includes(id))]; send(project, source, first, -12, true); validateProjectIntegrity(project);
    const result = dawProjectXml(project); expect(sends(result.xml)[0].destination).toBe(channel(result.xml, first.name)); expect(result.xml).toMatch(/name="Ideas"[^>]*><Channel[^>]*>.*?<Sends>/); expect(result.omissions.find(item => item.kind === 'send-routing')).toBeUndefined();
  });

  it('retains complete unsupported source/destination records and independent fallback data', () => {
    const { project, source, master, first } = fixture(); const folder = createTrack('folder', 'Folder', '#fff'); project.tracks[folder.id] = folder; project.trackOrder.push(folder.id);
    const originals = [send(project, master, first, -6), send(project, folder, first, -9), send(project, source, source, -12)];
    validateProjectIntegrity(project); const result = dawProjectXml(project); expect(sends(result.xml)).toEqual([]);
    for (const original of originals) expect(result.omissions).toContainEqual(expect.objectContaining({ kind: 'send-routing', sourceId: original.id, data: original }));
    const copy = result.omissions.find(item => item.sourceId === originals[0].id)!.data as Send; copy.gainDb = 0; expect(originals[0].gainDb).toBe(-6);
  });

  it('omits every enabled send participating in native output/send feedback while preserving independent sends and original metadata', () => {
    const { project, source, first, second } = fixture(); const forward = send(project, first, second, -6); const back = send(project, second, first, -9); const independent = send(project, source, first, -12);
    validateProjectIntegrity(project); const before = structuredClone(project); const result = dawProjectXml(project); expect(sends(result.xml)).toHaveLength(1); expect(sends(result.xml)[0].destination).toBe(channel(result.xml, first.name));
    for (const original of [forward, back]) expect(result.omissions).toContainEqual(expect.objectContaining({ kind: 'send-routing', sourceId: original.id, description: expect.stringMatching(/feedback/i), data: original }));
    expect(result.omissions.find(item => item.sourceId === independent.id)).toBeUndefined(); expect(project).toEqual(before);
  });

  it('detects output/send feedback and self loops while preserving disabled routes exactly', () => {
    const { project, first, second } = fixture(); first.routing.outputTrackId = second.id;
    const back = send(project, second, first, -6); const self = send(project, second, second, -9); const disabled = send(project, second, first, -12, true, false);
    validateProjectIntegrity(project); const result = dawProjectXml(project); expect(sends(result.xml)).toHaveLength(1); expect(sends(result.xml)[0]).toMatchObject({ type: 'pre', enabled: 'false' });
    for (const original of [back, self]) expect(result.omissions.find(item => item.sourceId === original.id)?.description).toMatch(/feedback/i); expect(result.omissions.find(item => item.sourceId === disabled.id)).toBeUndefined();
  });

  it('writes native sends and original fallback collections into the actual archive', async () => {
    const { project, source, first } = fixture(); const original = send(project, source, first, -6, true); const before = structuredClone(project); const root = await mkdtemp(join(tmpdir(), 'aimuse-daw-sends-'));
    try {
      const destination = join(root, 'sends.dawproject'); await writeDawProject(project, destination, () => undefined); const members = unzipSync(await readFile(destination)); const xml = strFromU8(members['project.xml']); const report = JSON.parse(strFromU8(members['fallback-report.json']));
      expect(sends(xml)[0]).toMatchObject({ destination: channel(xml, first.name), type: 'pre', enabled: 'true' }); expect(report.sends[original.id]).toEqual(original); expect(report.omissions.find((entry: { kind: string }) => entry.kind === 'send-routing')).toBeUndefined(); expect(project).toEqual(before);
    } finally { await rm(root, { recursive: true, force: true }); }
  });
});
