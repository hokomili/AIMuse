import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync, strFromU8 } from 'fflate';
import { describe, expect, it } from 'vitest';
import { createProject, createTrack, entityBase, validateProjectIntegrity, type MidiClip } from '@aimuse/core';
import { dawProjectXml } from '../../src/main/dawproject-xml';
import { writeDawProject } from '../../src/main/dawproject-archive';

function fixture() {
  const project = createProject('song'); const source = project.tracks[project.trackOrder[0]]; source.name = 'Nested source'; const master = Object.values(project.tracks).find(track => track.kind === 'master')!;
  const outer = createTrack('folder', 'Outer', '#fff'); const inner = createTrack('folder', 'Inner', '#fff'); const sibling = createTrack('instrument', 'Earlier sibling', '#fff'); const aux = createTrack('aux', 'Nested return', '#fff'); const other = createTrack('instrument', 'Other root', '#fff');
  outer.collapsed = true; inner.collapsed = true; inner.parentId = outer.id; sibling.parentId = outer.id; source.parentId = inner.id; aux.parentId = inner.id;
  outer.childTrackIds = [sibling.id, inner.id]; inner.childTrackIds = [source.id, aux.id];
  for (const track of [inner, aux, other, outer, sibling]) project.tracks[track.id] = track;
  project.trackOrder = [outer.id, master.id, other.id]; source.routing.outputTrackId = aux.id; aux.routing.outputTrackId = master.id;
  validateProjectIntegrity(project); return { project, source, master, outer, inner };
}
function trackPaths(xml: string) {
  const stack: string[] = []; const paths: string[] = [];
  for (const [tag] of xml.matchAll(/<\/?Track\b[^>]*>/g)) {
    if (tag.startsWith('</')) { stack.pop(); continue; }
    const name = tag.match(/\bname="([^"]+)"/)![1]; stack.push(name); paths.push(stack.join('/'));
  }
  expect(stack).toEqual([]); return paths;
}
const expected = ['Outer', 'Outer/Earlier sibling', 'Outer/Inner', 'Outer/Inner/Nested source', 'Outer/Inner/Nested return', 'Master', 'Other root'];

describe('DAWproject native folder hierarchy', () => {
  it('nests complete stored folder relationships in sibling order while preserving channel targets and source state', () => {
    const { project } = fixture(); const before = structuredClone(project); const result = dawProjectXml(project);
    expect(trackPaths(result.xml)).toEqual(expected); expect(result.omissions.find(item => item.kind === 'track-hierarchy')).toBeUndefined(); expect(project).toEqual(before);
    const ids = [...result.xml.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]); expect(new Set(ids).size).toBe(ids.length);
    for (const match of result.xml.matchAll(/(?:parameter|track|destination)="([^"]+)"/g)) expect(ids).toContain(match[1]);
    const sourceChannel = result.xml.match(/name="Nested source"[^>]*><Channel[^>]*destination="([^"]+)"/)![1]; const auxChannel = result.xml.match(/name="Nested return"[^>]*><Channel[^>]*\bid="([^"]+)"/)![1]; expect(sourceChannel).toBe(auxChannel);
  });

  it('retains a flat export and complete original relationship report for ambiguous raw metadata without repairing it', () => {
    const { project, outer, source } = fixture(); outer.childTrackIds.push(source.id); const before = structuredClone(project); const result = dawProjectXml(project);
    expect(trackPaths(result.xml).every(path => !path.includes('/'))).toBe(true); expect(trackPaths(result.xml)).toHaveLength(7);
    const hierarchy = result.omissions.find(item => item.kind === 'track-hierarchy')!.data as Array<{ id: string; parentId?: string; childTrackIds: string[] }>;
    expect(hierarchy).toContainEqual({ id: outer.id, parentId: undefined, childTrackIds: outer.childTrackIds }); expect(project).toEqual(before);
    hierarchy.find(item => item.id === outer.id)!.childTrackIds.pop(); expect(outer.childTrackIds).toHaveLength(3);
  });

  it('keeps nested notes/controllers in arrangement lanes while writing native hierarchy into the actual archive', async () => {
    const { project, source } = fixture(); const note = { ...entityBase('note'), startTick: 0, durationTicks: 240, pitch: 60, channel: 15, velocity: 0.8, releaseVelocity: 0.5, probability: 1 };
    const cc = { ...entityBase('cc'), tick: 120, controller: 11, value: 0.75, channel: 15 };
    const clip: MidiClip = { ...entityBase('clip'), kind: 'midi', name: 'Nested phrase', trackId: source.id, color: '#fff', startTick: 960, durationTicks: 960, muted: false, gainDb: 0, loopEnabled: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, notes: { [note.id]: note }, noteOrder: [note.id], controls: { [cc.id]: cc }, controlOrder: [cc.id], pitchBends: {}, pitchBendOrder: [] };
    project.clips[clip.id] = clip; source.clipIds.push(clip.id); validateProjectIntegrity(project); const before = structuredClone(project); const root = await mkdtemp(join(tmpdir(), 'aimuse-daw-hierarchy-'));
    try {
      const destination = join(root, 'hierarchy.dawproject'); await writeDawProject(project, destination, () => undefined); const members = unzipSync(await readFile(destination));
      const xml = strFromU8(members['project.xml']); const report = JSON.parse(strFromU8(members['fallback-report.json'])); expect(trackPaths(xml)).toEqual(expected);
      expect(xml).toContain('name="Nested phrase"'); expect(xml).toContain('<Target expression="channelController" channel="15" controller="11"/>');
      const target = xml.match(/<Track[^>]*id="([^"]+)" name="Nested source"/)![1]; expect(xml).toContain(`<Lanes track="${target}"`);
      expect(report.omissions.find((entry: { kind: string }) => entry.kind === 'track-hierarchy')).toBeUndefined(); expect(project).toEqual(before);
    } finally { await rm(root, { recursive: true, force: true }); }
  });
});
