import { describe, expect, it } from 'vitest';
import { createProject, createTrack, entityBase, normalizeTrackAutomationValue, type AIMuseProject, type AutomationLane, type AutomationPoint, type Track } from '@aimuse/core';
import { dawProjectXml } from '../../src/main/dawproject-xml';

function lane(project: AIMuseProject, track: Track, parameter: 'gainDb' | 'pan', values: Array<[number, number, AutomationPoint['curve']?]>): AutomationLane {
  const points = values.map(([tick, value, curve = 'linear']) => ({ ...entityBase('point'), tick, value: normalizeTrackAutomationValue(parameter, value), curve }));
  const result: AutomationLane = { ...entityBase('lane'), trackId: track.id, target: { kind: 'track', parameter }, points: Object.fromEntries(points.map(point => [point.id, point])), pointOrder: points.map(point => point.id), visible: false, armed: false };
  project.automationLanes[result.id] = result; track.automationLaneIds.push(result.id); return result;
}
function timelines(xml: string) {
  return [...xml.matchAll(/<Points\b([^>]*)>(.*?)<\/Points>/g)].map(match => ({
    attributes: match[1], target: match[2].match(/<Target parameter="([^"]+)"\/>/)?.[1],
    points: [...match[2].matchAll(/<RealPoint time="([^"]+)" value="([^"]+)" interpolation="([^"]+)"\/>/g)].map(point => ({ time: Number(point[1]), value: Number(point[2]), curve: point[3] })),
  }));
}
function targets(xml: string, parameter: 'Pan' | 'Volume') {
  return [...xml.matchAll(new RegExp(`<${parameter} [^>]*id="([^"]+)"`, 'g'))].map(match => match[1]);
}

describe('DAWproject track automation', () => {
  it('exports active pan and decibel-domain volume with exact target references and unchanged canonical content', () => {
    const project = createProject('song'); const track = project.tracks[project.trackOrder[0]]; track.gainDb = -3; track.pan = -0.25;
    lane(project, track, 'gainDb', [[960, -24], [2880, 0, 'hold']]); lane(project, track, 'pan', [[0, -1], [1920, 1, 'hold']]);
    const before = structuredClone(project); const result = dawProjectXml(project); const values = timelines(result.xml);
    expect(values).toHaveLength(2);
    const volume = values.find(value => value.target === targets(result.xml, 'Volume')[0])!; const pan = values.find(value => value.target === targets(result.xml, 'Pan')[0])!;
    expect(volume.attributes).toContain('timeUnit="beats"'); expect(volume.attributes).toContain('unit="decibel"');
    expect(volume.points).toEqual([{ time: 0, value: -3, curve: 'hold' }, { time: 1, value: -24, curve: 'linear' }, { time: 3, value: 0, curve: 'hold' }]);
    expect(result.xml).toMatch(/<Volume max="24" min="-120" unit="decibel" value="-3"/);
    expect(pan.attributes).toContain('unit="normalized"'); expect(pan.points).toEqual([{ time: 0, value: 0, curve: 'linear' }, { time: 2, value: 1, curve: 'hold' }]);
    expect(result.omissions.filter(item => item.kind === 'automation')).toEqual([]); expect(project).toEqual(before);
    const ids = [...result.xml.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]); expect(new Set(ids).size).toBe(ids.length);
    for (const match of result.xml.matchAll(/(?:parameter|track)="([^"]+)"/g)) expect(ids).toContain(match[1]);
  });

  it('covers the declared static gain range and preserves automation endpoints without clamping', () => {
    const project = createProject('song'); const track = project.tracks[project.trackOrder[0]]; track.gainDb = 24;
    let result = dawProjectXml(project); const volume = result.xml.match(/<Volume max="([^"]+)" min="([^"]+)" unit="linear" value="([^"]+)"/)!;
    expect(Number(volume[3])).toBeCloseTo(10 ** (24 / 20), 12); expect(Number(volume[1])).toBeGreaterThanOrEqual(Number(volume[3]));
    lane(project, track, 'gainDb', [[960, -60], [1920, 12, 'hold']]); result = dawProjectXml(project);
    expect(timelines(result.xml)[0].points).toEqual([{ time: 0, value: 24, curve: 'hold' }, { time: 1, value: -60, curve: 'linear' }, { time: 2, value: 12, curve: 'hold' }]);
    expect(result.xml).toMatch(/<Volume max="24" min="-120" unit="decibel" value="24"/);
  });

  it('preserves chronological and last-authored equal-tick precedence, fractional beats and static origin holds', () => {
    const project = createProject('song'); const track = project.tracks[project.trackOrder[0]]; track.pan = 0.5;
    const pan = lane(project, track, 'pan', [[960, 1, 'hold'], [240, -1, 'hold'], [240, 0], [480, 0.5]]);
    const before = structuredClone(pan); const result = dawProjectXml(project);
    expect(timelines(result.xml)[0].points).toEqual([{ time: 0, value: 0.75, curve: 'hold' }, { time: 0.25, value: 0.5, curve: 'linear' }, { time: 0.5, value: 0.75, curve: 'linear' }, { time: 1, value: 1, curve: 'hold' }]);
    expect(pan).toEqual(before);
  });

  it('targets source, aux and master independently without activating bypassed or empty lanes', () => {
    const project = createProject('song'); const source = project.tracks[project.trackOrder[0]]; const master = Object.values(project.tracks).find(track => track.kind === 'master')!;
    const aux = createTrack('aux', 'Aux automation', '#fff'); project.tracks[aux.id] = aux; project.trackOrder.push(aux.id); source.routing.outputTrackId = aux.id;
    lane(project, source, 'pan', [[0, -1]]); lane(project, aux, 'gainDb', [[0, -12, 'hold']]); lane(project, master, 'pan', [[0, 1]]);
    const bypassed = lane(project, source, 'gainDb', [[0, -30]]); bypassed.bypassed = true; const empty = lane(project, master, 'gainDb', []);
    const result = dawProjectXml(project); const values = timelines(result.xml); expect(values).toHaveLength(3);
    expect(values.map(value => value.target).sort()).toEqual([targets(result.xml, 'Pan')[0], targets(result.xml, 'Pan')[1], targets(result.xml, 'Volume')[2]].sort());
    expect(result.xml.match(/<Volume[^>]*unit="linear"/g)).toHaveLength(2);
    for (const original of [bypassed, empty]) expect(result.omissions).toContainEqual(expect.objectContaining({ kind: 'automation', sourceId: original.id, data: original }));
  });

  it('keeps collapsed nested tracks, valid parameter references and stored sibling order in the complete export', () => {
    const project = createProject('song'); const track = project.tracks[project.trackOrder[0]]; track.name = 'Nested & <notes>';
    const outer = createTrack('folder', 'Outer', '#fff'); const inner = createTrack('folder', 'Inner', '#fff'); outer.collapsed = true; inner.collapsed = true;
    inner.parentId = outer.id; outer.childTrackIds = [inner.id]; track.parentId = inner.id; inner.childTrackIds = [track.id];
    project.tracks[outer.id] = outer; project.tracks[inner.id] = inner; project.trackOrder = [outer.id, ...project.trackOrder.filter(id => id !== track.id)];
    lane(project, track, 'pan', [[0, -1], [960, 1]]); const folder = lane(project, outer, 'gainDb', [[0, -12]]);
    const before = structuredClone(project); const result = dawProjectXml(project);
    expect(result.xml.match(/<Track /g)).toHaveLength(4); expect(result.xml).toContain('name="Nested &amp; &lt;notes&gt;"');
    expect(result.xml.indexOf('name="Outer"')).toBeLessThan(result.xml.indexOf('name="Inner"')); expect(result.xml.indexOf('name="Inner"')).toBeLessThan(result.xml.indexOf('name="Nested &amp;'));
    expect(timelines(result.xml)[0].target).toBe(targets(result.xml, 'Pan')[2]);
    const ids = [...result.xml.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
    for (const match of result.xml.matchAll(/(?:parameter|track|destination)="([^"]+)"/g)) expect(ids).toContain(match[1]);
    expect(result.omissions).toContainEqual(expect.objectContaining({ sourceId: folder.id, description: expect.stringMatching(/folder/i), data: folder }));
    expect(result.omissions.find(item => item.kind === 'track-hierarchy')).toBeUndefined(); expect(project).toEqual(before);
  });

  it('retains every ambiguous active duplicate instead of choosing one and still exports an independent target', () => {
    const project = createProject('song'); const track = project.tracks[project.trackOrder[0]];
    const first = lane(project, track, 'gainDb', [[0, -12]]); const second = lane(project, track, 'gainDb', [[0, -24]]); lane(project, track, 'pan', [[0, 0]]);
    const result = dawProjectXml(project); expect(timelines(result.xml)).toHaveLength(1); expect(timelines(result.xml)[0].target).toBe(targets(result.xml, 'Pan')[0]);
    for (const original of [first, second]) expect(result.omissions).toContainEqual(expect.objectContaining({ kind: 'automation', sourceId: original.id, description: expect.stringMatching(/multiple active/i), data: original }));
  });

  it('retains bypassed duplicates without suppressing the one active timeline', () => {
    const project = createProject('song'); const track = project.tracks[project.trackOrder[0]];
    lane(project, track, 'pan', [[0, -1], [960, 1]]); const bypassed = lane(project, track, 'pan', [[0, 0]]); bypassed.bypassed = true;
    const result = dawProjectXml(project); expect(timelines(result.xml)).toHaveLength(1); expect(result.omissions).toContainEqual(expect.objectContaining({ sourceId: bypassed.id, description: expect.stringMatching(/bypassed/i), data: bypassed }));
  });

  it('retains complete Bezier and device lanes with explicit reasons and independent report data', () => {
    const project = createProject('song'); const track = project.tracks[project.trackOrder[0]];
    const curved = lane(project, track, 'gainDb', [[0, -24, 'bezier'], [1920, 0]]); curved.points[curved.pointOrder[0]].tension = 0.8;
    const device = lane(project, track, 'pan', [[0, -1]]); device.target = { kind: 'device', deviceId: 'passive-unmapped-device', parameterId: 'cutoff' };
    const result = dawProjectXml(project); expect(timelines(result.xml)).toEqual([]);
    for (const original of [curved, device]) expect(result.omissions).toContainEqual(expect.objectContaining({ kind: 'automation', sourceId: original.id, data: original }));
    expect(result.fallbacks.join(' ')).toMatch(/Bezier/); expect(result.fallbacks.join(' ')).toMatch(/device automation/i);
    const report = result.omissions.find(item => item.sourceId === curved.id)!.data as AutomationLane; report.points[report.pointOrder[0]].value = 1;
    expect(curved.points[curved.pointOrder[0]].value).toBe(normalizeTrackAutomationValue('gainDb', -24));
  });
});
