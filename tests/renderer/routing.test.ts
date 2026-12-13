import { describe, expect, it } from 'vitest';
import { createProject, createTrack, entityBase } from '@aimuse/core';
import { availableRoutingDestinations, availableCompressorKeySources } from '../../src/renderer/routing';

describe('routing destination choices', () => {
  it('excludes feedback across output and enabled send edges, while allowing disabled sends and the master', () => {
    const project = createProject('song'); const source = createTrack('aux', 'Source', '#14b8a6');
    const next = createTrack('aux', 'Next', '#14b8a6'); const viaSend = createTrack('aux', 'Via send', '#14b8a6');
    for (const track of [source, next, viaSend]) { project.tracks[track.id] = track; project.trackOrder.push(track.id); }
    next.routing.outputTrackId = source.id;
    const send = { ...entityBase('send'), sourceTrackId: viaSend.id, destinationTrackId: next.id, gainDb: -12, preFader: false, enabled: true };
    project.sends[send.id] = send;
    const master = project.trackOrder.find(id => project.tracks[id].kind === 'master')!;
    expect(availableRoutingDestinations(project, source.id).map(track => track.id)).toEqual([master]);
    send.enabled = false;
    expect(availableRoutingDestinations(project, source.id).map(track => track.id)).toEqual([master, viaSend.id]);
    next.routing.outputTrackId = master;
    expect(availableRoutingDestinations(project, source.id).map(track => track.id)).toEqual([master, next.id, viaSend.id]);
  });
  it('includes detector edges when filtering send/output destinations and key sources', () => {
    const project = createProject('song'); const target = project.tracks[project.trackOrder[0]]; const source = createTrack('aux', 'Source', '#abc'); const via = createTrack('aux', 'Via', '#abc'); const folder = createTrack('folder', 'Folder', '#abc');
    for (const track of [source, via, folder]) { project.tracks[track.id] = track; project.trackOrder.push(track.id); }
    const device = { ...entityBase('device'), trackId: source.id, format: 'builtin' as const, builtinKind: 'compressor' as const, name: 'Key', bypassed: true, degraded: false, latencySamples: 0, parameters: {} }; project.devices[device.id] = device; source.deviceIds.push(device.id);
    const route = { ...entityBase('sidechain'), sourceTrackId: target.id, destinationDeviceId: device.id, busIndex: 0, enabled: true }; project.sidechains[route.id] = route;
    expect(availableCompressorKeySources(project, target.id).map(track => track.id)).toEqual([via.id]);
    expect(availableCompressorKeySources(project, source.id).map(track => track.id)).toContain(target.id);
    target.routing.outputTrackId = via.id; const send = { ...entityBase('send'), sourceTrackId: via.id, destinationTrackId: target.id, gainDb: 0, preFader: false, enabled: true }; project.sends[send.id] = send;
    expect(availableRoutingDestinations(project, source.id).map(track => track.id)).not.toContain(via.id);
    expect(availableCompressorKeySources(project, target.id, route.id).map(track => track.id)).toEqual([source.id]);
    route.enabled = false; send.enabled = false;
    expect(availableCompressorKeySources(project, target.id).map(track => track.id)).toEqual([source.id]);
    target.routing.outputTrackId = project.trackOrder[1]; expect(availableCompressorKeySources(project, target.id).map(track => track.id)).toEqual([source.id, via.id]);
  });
  it('includes collapsed and deeply nested tracks in tree order without changing hierarchy or routing', () => {
    const project = createProject('song'); const target = project.tracks[project.trackOrder[0]]; target.kind = 'aux';
    const folder = createTrack('folder', 'Collapsed', '#abc'); const nested = createTrack('folder', 'Nested', '#abc'); const source = createTrack('audio', 'Nested key', '#abc'); const deepReturn = createTrack('aux', 'Deep return', '#abc'); const parentReturn = createTrack('aux', 'Parent return', '#abc');
    folder.collapsed = nested.collapsed = true; nested.parentId = folder.id; source.parentId = deepReturn.parentId = nested.id; parentReturn.parentId = folder.id; folder.childTrackIds = [nested.id, parentReturn.id]; nested.childTrackIds = [source.id, deepReturn.id];
    for (const track of [parentReturn, source, folder, deepReturn, nested]) project.tracks[track.id] = track; project.trackOrder.push(folder.id);
    const before = structuredClone(project);
    expect(availableRoutingDestinations(project, target.id).map(track => track.id)).toEqual([project.trackOrder[1], deepReturn.id, parentReturn.id]);
    expect(availableCompressorKeySources(project, target.id).map(track => track.id)).toEqual([source.id, deepReturn.id, parentReturn.id]);
    deepReturn.routing.outputTrackId = target.id; expect(availableRoutingDestinations(project, target.id).map(track => track.id)).toEqual([project.trackOrder[1], parentReturn.id]); delete deepReturn.routing.outputTrackId;
    expect(project).toEqual(before);
  });
});
