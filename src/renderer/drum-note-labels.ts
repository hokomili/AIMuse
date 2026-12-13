import type { AIMuseProject } from '@aimuse/core';

/** Label a valid first/sole active Drum Rack; bypassed or invalid chains keep pitch editing. */
export function drumNoteLabels(project: AIMuseProject, trackId: string): Map<number, string> | undefined {
  const devices = (project.tracks[trackId]?.deviceIds ?? []).map(id => project.devices[id]).filter(device => device && !device.bypassed);
  if (devices[0]?.builtinKind !== 'drum-rack' || devices.filter(device => ['soundfont', 'sampler', 'drum-rack', 'subtractive-synth'].includes(device.builtinKind ?? '')).length !== 1) return undefined;
  return new Map([...(devices[0].drumRack?.pads ?? [])].sort((a, b) => a.note - b.note).map(pad => { const name = project.assets[pad.assetId]?.name ?? 'Unavailable sample', count = pad.velocityLayers?.length ?? 0; return [pad.note, name + (count ? ` · ${count} velocity layer${count === 1 ? '' : 's'}` : '')]; }));
}
export const drumNoteLabel = (labels: Map<number, string>, pitch: number): string => `${pitch} · ${labels.get(pitch) ?? 'Unmapped (silent)'}`;
