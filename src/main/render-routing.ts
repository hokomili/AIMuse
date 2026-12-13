import type { AIMuseProject, Id, Track } from '@aimuse/core';
import { UnsupportedAudioRenderError } from './audio-render-error';

export interface RenderInput { source: Track; gainDb: number; preFader: boolean }
export const renderNodeKey = (id: Id, fullSource: boolean): string => JSON.stringify([id, fullSource]);

/** Audible routes and detector dependencies are acyclic; only audible routes select clips. */
export function renderRouting(project: AIMuseProject, tracks: Track[], master: Track) {
  const inputs = new Map<Id, RenderInput[]>();
  const outputs = new Map<Id, Id[]>();
  const preFaderSources = new Set<Id>();
  const sidechainSources = new Map<Id, Track>();
  const connect = (source: Track, destination: Track, gainDb = 0, preFader = false) => {
    inputs.set(destination.id, [...(inputs.get(destination.id) ?? []), { source, gainDb, preFader }]);
    outputs.set(source.id, [...(outputs.get(source.id) ?? []), destination.id]);
    if (preFader) preFaderSources.add(source.id);
  };
  for (const track of tracks) {
    if (track.id === master.id) continue;
    const destination = project.tracks[track.routing.outputTrackId ?? master.id];
    if (!destination || !['aux', 'master'].includes(destination.kind)) throw new Error(`${track.name}: output must route to an aux or master track.`);
    connect(track, destination);
  }
  for (const send of Object.values(project.sends)) {
    if (!send.enabled) continue;
    const source = project.tracks[send.sourceTrackId]; const destination = project.tracks[send.destinationTrackId];
    if (!source || ['folder', 'master'].includes(source.kind) || destination?.kind !== 'aux') throw new UnsupportedAudioRenderError(`Send ${send.id}: sends require an audio-producing non-master source and an aux destination. Disable or correct this route.`);
    if (!Number.isFinite(send.gainDb) || send.gainDb < -120 || send.gainDb > 24) throw new Error(`Send ${send.id}: gain must be from -120 to +24 dB.`);
    connect(source, destination, send.gainDb, send.preFader);
  }
  const reachable = new Map<Id, Set<Id>>(); const visiting = new Set<Id>();
  const visit = (id: Id): Set<Id> => {
    const cached = reachable.get(id); if (cached) return cached;
    if (visiting.has(id)) throw new Error(`Cyclic output/send routing at ${project.tracks[id].name}. Disable the feedback route before rendering.`);
    visiting.add(id); const result = new Set<Id>([id]);
    for (const destination of outputs.get(id) ?? []) for (const downstream of visit(destination)) result.add(downstream);
    visiting.delete(id); reachable.set(id, result); return result;
  };
  for (const track of tracks) visit(track.id);
  const dependencies = new Map([...outputs].map(([id, destinations]) => [id, [...destinations]]));
  for (const route of Object.values(project.sidechains)) {
    if (!route.enabled) continue;
    const device = project.devices[route.destinationDeviceId]; const target = device && project.tracks[device.trackId];
    const fail = (reason: string): never => { throw new UnsupportedAudioRenderError(`Sidechain ${route.id}: ${reason}. Disable/correct the route or render externally. See aimuse_help topic rendering.`); };
    if (!device || !target || target.kind === 'folder' || !target.deviceIds.includes(device.id)) fail('destination insert is missing or differently owned');
    if (device.bypassed) continue;
    if (device.format !== 'builtin' || device.builtinKind !== 'compressor' || route.busIndex !== 0) fail('rendering supports only built-in Compressor external bus 0');
    const source = project.tracks[route.sourceTrackId];
    if (!source || ['folder', 'master'].includes(source.kind)) fail('source must be an audio-producing non-master track');
    if (sidechainSources.has(device.id)) fail('multiple enabled routes target the same Compressor; keep one external source');
    sidechainSources.set(device.id, source);
    dependencies.set(source.id, [...(dependencies.get(source.id) ?? []), target.id]);
  }
  const checked = new Set<Id>(); const checking = new Set<Id>();
  const check = (id: Id) => {
    if (checked.has(id)) return;
    if (checking.has(id)) throw new Error(`Cyclic output/send/sidechain routing at ${project.tracks[id].name}. Disable the feedback route before rendering.`);
    checking.add(id); for (const destination of dependencies.get(id) ?? []) check(destination);
    checking.delete(id); checked.add(id);
  };
  for (const track of tracks) check(track.id);
  // Detector-only renders keep full source clips in selected/solo/stem mixes.
  // Separate nodes prevent a cached detector source from becoming audible there.
  const consumerCounts = (root: Id, isolatedDetectors = false): Map<string, number> => {
    const counts = new Map<string, number>(); const seen = new Set<string>();
    const collect = (id: Id, fullSource: boolean) => {
      const key = renderNodeKey(id, fullSource);
      if (seen.has(key) || project.tracks[id].mute) return; seen.add(key);
      const edge = (source: Track, full: boolean) => { const key = renderNodeKey(source.id, full); counts.set(key, (counts.get(key) ?? 0) + 1); collect(source.id, full); };
      for (const input of inputs.get(id) ?? []) edge(input.source, fullSource);
      for (const deviceId of project.tracks[id].deviceIds) { const source = sidechainSources.get(deviceId); if (source) edge(source, isolatedDetectors); }
    };
    collect(root, false); return counts;
  };
  return { inputs, reachable, preFaderSources, sidechainSources, consumerCounts };
}
