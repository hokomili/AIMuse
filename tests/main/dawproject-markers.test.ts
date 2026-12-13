import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync, strFromU8 } from 'fflate';
import { describe, expect, it } from 'vitest';
import { createProject, entityBase, validateProjectIntegrity, type AIMuseProject, type Marker } from '@aimuse/core';
import { dawProjectXml } from '../../src/main/dawproject-xml';
import { writeDawProject } from '../../src/main/dawproject-archive';

function marker(project: AIMuseProject, tick: number, name: string, kind: Marker['kind'] = 'marker', endTick?: number) {
  const result: Marker = { ...entityBase('marker'), tick, name, color: '#38bdf8', kind, ...(endTick === undefined ? {} : { endTick }) };
  project.markers[result.id] = result; project.markerOrder.push(result.id); return result;
}

describe('DAWproject arrangement point markers', () => {
  it('exports exact beat positions and stored point order without changing canonical markers', () => {
    const project = createProject('song'); marker(project, 3840, 'Later authored first'); marker(project, 0, 'Origin'); marker(project, 240, 'Fraction');
    validateProjectIntegrity(project); const before = structuredClone(project); const result = dawProjectXml(project);
    expect(result.xml).toMatch(/<Markers timeUnit="beats" id="[^"]+"><Marker time="4" name="Later authored first" color="#38bdf8"\/><Marker time="0" name="Origin" color="#38bdf8"\/><Marker time="0.25" name="Fraction" color="#38bdf8"\/><\/Markers>/);
    expect(result.xml.indexOf('<Markers ')).toBeLessThan(result.xml.indexOf('<TempoAutomation '));
    expect(result.omissions.filter(item => ['song-structure', 'marker-kind'].includes(item.kind))).toEqual([]); expect(project).toEqual(before);
  });

  it('escapes marker labels and colors and retains a nondefault point kind as explicit original data', () => {
    const project = createProject('song'); const cue = marker(project, 960, 'Cue <雪> & "two" \'apostrophe\'', 'cue'); cue.color = '#fff'; const pointRegion = marker(project, 1920, 'Point region', 'region');
    const result = dawProjectXml(project); expect(result.xml).toContain('<Marker time="1" name="Cue &lt;雪&gt; &amp; &quot;two&quot; &apos;apostrophe&apos;" color="#fff"/>');
    expect(result.xml).toContain('<Marker time="2" name="Point region"');
    for (const original of [cue, pointRegion]) expect(result.omissions).toContainEqual(expect.objectContaining({ kind: 'marker-kind', sourceId: original.id, data: original }));
    const retained = result.omissions.find(item => item.sourceId === cue.id)!.data as Marker; retained.kind = 'marker'; expect(cue.kind).toBe('cue');
  });

  it('retains full range and section records while exporting independent points regardless of marker kind', () => {
    const project = createProject('song'); const range = marker(project, 960, 'Range with marker kind', 'marker', 1920); const point = marker(project, 2400, 'Independent point');
    const section = { ...entityBase('section'), name: 'Verse', startTick: 0, endTick: 3840, color: '#fff', energy: 0.6, prompt: 'Original section intent' }; project.sections[section.id] = section; project.sectionOrder.push(section.id);
    validateProjectIntegrity(project); const result = dawProjectXml(project); expect(result.xml).not.toContain('name="Range with marker kind"'); expect(result.xml).toContain('<Marker time="2.5" name="Independent point"');
    const data = result.omissions.find(item => item.kind === 'song-structure')!.data as { markers: AIMuseProject['markers']; markerOrder: string[]; sections: AIMuseProject['sections']; sectionOrder: string[] };
    expect(data).toEqual({ markers: { [range.id]: range }, markerOrder: [range.id], sections: { [section.id]: section }, sectionOrder: [section.id] });
    expect(data.markers[point.id]).toBeUndefined(); data.markers[range.id].endTick = 9999; data.sections[section.id].name = 'Changed copy'; expect(range.endTick).toBe(1920); expect(section.name).toBe('Verse');
  });

  it('does not emit an empty marker container for empty or range-only projects', () => {
    const project = createProject('song'); expect(dawProjectXml(project).xml).not.toContain('<Markers ');
    const range = marker(project, 0, 'Only range', 'cue', 960); const result = dawProjectXml(project); expect(result.xml).not.toContain('<Markers ');
    expect(result.omissions).toContainEqual(expect.objectContaining({ kind: 'song-structure', data: expect.objectContaining({ markers: { [range.id]: range } }) }));
  });

  it('writes point markers and complete unmapped ranges/sections into the actual archive without mutating the source', async () => {
    const project = createProject('song'); marker(project, 3840, 'Archive landmark'); const range = marker(project, 960, 'Archive range', 'region', 1920); const before = structuredClone(project);
    validateProjectIntegrity(project); const root = await mkdtemp(join(tmpdir(), 'aimuse-daw-markers-'));
    try {
      const destination = join(root, 'markers.dawproject'); await writeDawProject(project, destination, () => undefined);
      const members = unzipSync(await readFile(destination)); const xml = strFromU8(members['project.xml']); const report = JSON.parse(strFromU8(members['fallback-report.json']));
      expect(xml).toContain('<Marker time="4" name="Archive landmark"'); expect(xml).not.toContain('name="Archive range"');
      expect(report.omissions.find((entry: { kind: string }) => entry.kind === 'song-structure').data.markers[range.id]).toEqual(range); expect(project).toEqual(before);
    } finally { await rm(root, { recursive: true, force: true }); }
  });
});
