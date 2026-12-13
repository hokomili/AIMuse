import { z } from 'zod';
import { tempoAtTick } from '../../packages/core/src/time';
import { createId, type AIMuseProject, type ProjectOperation } from '@aimuse/core';
import { BUNDLED_SOUNDFONT } from '../common/soundfont-library';
import { PUBLIC_OPERATION_KINDS } from './composition-help';

export const ViewSchema = z.enum(['tracks', 'clips', 'notes', 'devices', 'assets', 'structure', 'mix', 'sfx', 'automation', 'routing', 'takes', 'versions', 'events']);
export type ProjectView = z.infer<typeof ViewSchema>;

function page<T, U>(values: T[], offset: number, limit: number, describe: (item: T) => U) {
  const end = offset + limit;
  return { total: values.length, offset, nextOffset: end < values.length ? end : null, items: values.slice(offset, end).map(describe) };
}

/** Return summaries only. Avoid copying every note, waveform, asset or undo item into the response. */
export function readProjectView(project: AIMuseProject, view: ProjectView, offset: number, limit: number, trackId?: string, clipId?: string) {
  const header = { projectId: project.id, name: project.name, kind: project.kind, revision: project.revision, view, ppq: project.settings.ppq,
    tempo: tempoAtTick(project, 0), tracks: Object.keys(project.tracks).length, clips: Object.keys(project.clips).length };
  const track = trackId && Object.hasOwn(project.tracks, trackId) ? project.tracks[trackId] : undefined;
  if (trackId && !track) return { ...header, error: 'track_not_found' };
  if (view === 'notes' || view === 'events') {
    const clip = clipId && Object.hasOwn(project.clips, clipId) ? project.clips[clipId] : undefined;
    if (!clip || clip.kind !== 'midi') return { ...header, error: 'midi_clip_not_found' };
    if (view === 'events') {
      const events = [
        ...clip.controlOrder.map(id => { const { tick, revision, controller, value, channel } = clip.controls[id]; return { type: 'control', id, tick, revision, controller, value, channel }; }),
        ...clip.pitchBendOrder.map(id => { const { tick, revision, value, channel } = clip.pitchBends[id]; return { type: 'pitch-bend', id, tick, revision, value, channel }; }),
      ];
      return { ...header, clipId, clipRevision: clip.revision, ...page(events.sort((a, b) => a.tick - b.tick), offset, limit, item => item) };
    }
    return { ...header, clipId, clipRevision: clip.revision, target: { clipId, revision: clip.revision }, startTick: clip.startTick, durationTicks: clip.durationTicks,
      ...page(clip.noteOrder, offset, limit, id => {
        const { startTick, pitch, durationTicks, velocity, channel, revision } = clip.notes[id];
        return { id, revision, startTick, pitch, durationTicks, velocity, channel, beats: [startTick / header.ppq, durationTicks / header.ppq] };
      }) };
  }
  if (view === 'clips') return { ...header, ...page(track?.clipIds ?? Object.keys(project.clips), offset, limit, id => {
    const clip = project.clips[id];
    return { id, trackId: clip.trackId, name: clip.name, revision: clip.revision, kind: clip.kind, startTick: clip.startTick, durationTicks: clip.durationTicks,
      muted: clip.muted, loopLengthTicks: clip.loopEnabled ? clip.loopLengthTicks : undefined,
      ...(clip.kind === 'midi' ? { notes: clip.noteOrder.length, target: { clipId: id, revision: clip.revision } } : { assetId: clip.assetId }) };
  }) };
  if (view === 'devices') return { ...header, ...page(track?.deviceIds ?? Object.keys(project.devices), offset, limit, id => {
    const { trackId, name, revision, builtinKind, bypassed, soundfont, format } = project.devices[id];
    return { id, trackId, name, revision, builtinKind, format, bypassed, soundfont };
  }) };
  if (view === 'assets') return { ...header, ...page(Object.values(project.assets), offset, limit,
    ({ id, name, kind, revision, sha256, sampleRate, durationSamples }) => ({ id, name, kind, revision, sha256, sampleRate, durationSamples })) };
  if (view === 'sfx') return { ...header, ...page(Object.values(project.sfxDeliverables), offset, limit,
    ({ id, revision, name, startTick, endTick, variantCount, seamlessLoop, exportFormat }) => ({ id, revision, name, startTick, endTick, variantCount, seamlessLoop, exportFormat })) };
  if (view === 'automation') return { ...header, ...page(track?.automationLaneIds ?? Object.keys(project.automationLanes), offset, limit, id => {
    const { trackId, revision, target, bypassed, pointOrder } = project.automationLanes[id];
    return { id, trackId, revision, target, bypassed: !!bypassed, points: pointOrder.length };
  }) };
  if (view === 'routing') return { ...header, ...page([
    ...Object.values(project.sends).map(({ id, revision, sourceTrackId, destinationTrackId, gainDb, preFader, enabled }) =>
      ({ type: 'send', id, revision, sourceTrackId, destinationTrackId, gainDb, preFader, enabled })),
    ...Object.values(project.sidechains).map(({ id, revision, sourceTrackId, destinationDeviceId, busIndex, enabled }) =>
      ({ type: 'sidechain', id, revision, sourceTrackId, destinationDeviceId, busIndex, enabled })),
  ], offset, limit, item => item) };
  if (view === 'takes') return { ...header, ...page([
    ...Object.values(project.takeLanes).map(({ id, revision, trackId, name, active, clipIds }) => ({ type: 'lane', id, revision, trackId, name, active, clips: clipIds.length })),
    ...Object.values(project.compSegments).map(({ id, revision, trackId, takeLaneId, startTick, endTick }) => ({ type: 'comp', id, revision, trackId, takeLaneId, startTick, endTick })),
  ], offset, limit, item => item) };
  if (view === 'versions') return { ...header, ...page([
    ...Object.values(project.variants).map(({ id, revision, name, status, projectRevision }) => ({ type: 'variant', id, revision, name, status, projectRevision })),
    ...Object.values(project.checkpoints).map(({ id, revision, name, automatic, projectRevision }) => ({ type: 'checkpoint', id, revision, name, automatic, projectRevision })),
  ], offset, limit, item => item) };
  if (view === 'structure') {
    const events = [
      ...project.tempoOrder.map(id => ({ type: 'tempo', id, tick: project.tempoEvents[id].tick, bpm: project.tempoEvents[id].bpm, revision: project.tempoEvents[id].revision })),
      ...project.timeSignatureOrder.map(id => { const { tick, numerator, denominator, revision } = project.timeSignatureEvents[id]; return { type: 'meter', id, tick, numerator, denominator, revision }; }),
      ...project.markerOrder.map(id => { const { tick, endTick, name, revision } = project.markers[id]; return { type: 'marker', id, tick, endTick, name, revision }; }),
      ...project.sectionOrder.map(id => { const { startTick, endTick, name, revision, energy } = project.sections[id]; return { type: 'section', id, tick: startTick, endTick, name, revision, energy }; }),
    ];
    return { ...header, ...page(events.sort((a, b) => a.tick - b.tick), offset, limit, item => item) };
  }
  const ordered = [];
  const seen = new Set<string>();
  const stack = [...project.trackOrder].reverse();
  while (stack.length) {
    const item = project.tracks[stack.pop()!];
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id); ordered.push(item);
    for (let i = item.childTrackIds.length - 1; i >= 0; i--) stack.push(item.childTrackIds[i]);
  }
  return { ...header, ...page(ordered, offset, limit, ({ id, kind, name, revision, createdAt, createdBy, parentId, gainDb, pan, mute, solo, routing, clipIds, deviceIds, automationLaneIds }) =>
    view === 'mix' ? { id, kind, name, revision, gainDb, pan, mute, solo, output: routing.outputTrackId, automationLanes: automationLaneIds.length }
      : { id, kind, name, revision, parentId, clips: clipIds.length, devices: deviceIds.length,
        target: kind === 'instrument' || kind === 'midi' ? { id, revision, kind, createdAt, createdBy } : undefined }) };
}

export function scoreExample(projectId: string) {
  return {
    projectId, clientOperationId: createId('score'), label: 'Piano and bass motif',
    score: [
      { name: 'Keys', beats: 4, repeat: 2, notes: [[0, 60, 1, 96], [1, 64, 0.5, 82], [1.5, 67, 1.5, 90], [3, 64, 1, 76]] },
      { name: 'Bass', program: 32, beats: 8, notes: [[0, 36, 3, 84], [4, 41, 3, 80]] },
    ],
  };
}

const shortcuts = [
  ['aimuse_help', 'starters', 'Editable game SFX pickup confirm impact variations and explore chase music loops, piano chords, drums'],
  ['aimuse_help', 'preview', 'Compare before and after edits as short audio previews without creating an asset'],
  ['aimuse_help', 'composition', 'Full operations example including SFX variations and effects'],
  ['aimuse_help', 'collaboration', 'Presence, edit locks and attribution'],
  ['aimuse_help', 'resources', 'Subscribe to project state changes and trace resources'],
  ['aimuse_help', 'instruments', 'Use an imported SF2 SoundFont bank or choose a preset'],
  ['aimuse_help', 'score', 'Compose a playable melody, bass, chords or drum loop in beats'],
  ['aimuse_help', 'presets', 'Search SoundFont instruments and drum kits by name'],
  ['aimuse_help', 'rendering', 'Check audible effects, synth, sampler, automation, mixing and loudness support'],
  ['aimuse_help', 'jobs-and-approvals', 'Check human approval and owner-only job boundaries'],
  ['aimuse_help', 'files-and-audit', 'File permissions, save, overwrite and recovery'],
  ['project_apply', 'score', 'Write parts, notes and repeated phrases in one undoable edit'],
  ['trace_replay', 'transactionId', 'Visualize a durable edit without applying it'],
  ['midi.semantic', 'transform', 'Transpose, quantize, humanize, arpeggiate, legato, velocity and groove'],
  ['aimuse_help', 'transform', 'Change a MIDI phrase, transpose, quantize, arpeggiate, legato or humanize a clip'],
  ['device.add', 'instrument', 'Add a synth, sampler, drum rack, SoundFont, EQ, compressor, delay, limiter or reverb'],
  ['track.update', 'mix', 'Volume, gain, pan, mute, solo, routing and track color'],
  ['clip.update', 'edit', 'Fades, loop, pitch, stretch, reverse, source trim and gain'],
];

export function findTasks(actions: Record<string, z.ZodType>, query: string, offset: number, limit: number) {
  const terms = query.toLowerCase().split(/[\s._-]+/).filter(Boolean);
  const matches = (text: string) => terms.every(term => text.toLowerCase().includes(term));
  const entries = [
    ...shortcuts.map(([tool, key, description]) => ({ tool, key, description })),
    ...Object.entries(actions).flatMap(([tool, schema]) => {
      const branches = schema.meta()?.oneOf as { title: string; properties: { action: { const: string } }; required: string[] }[];
      return branches.map(branch => ({ tool, key: branch.properties.action.const, description: branch.title, required: branch.required.slice(1) }));
    }),
    ...ViewSchema.options.map(key => ({ tool: 'project_observe', key, description: 'Inspect ' + key, required: ['notes', 'events'].includes(key) ? ['clipId'] : [] })),
    ...['master', 'stems', 'midi', 'dawproject', 'sfx-batch', 'pack'].map(key => ({ tool: 'export_manage', key, required: ['destination'], description: 'Export ' + key + (['master', 'stems', 'sfx-batch'].includes(key) ? ' WAV audio' : '') })),
    ...PUBLIC_OPERATION_KINDS.map(key => ({ tool: 'project_apply', key, description: key.replaceAll(/[.-]/g, ' ') })),
  ];
  return page(entries.filter(item => matches([item.tool, item.key, item.description].join(' '))), offset, limit, item => {
    const operationKind = item.tool.includes('.') ? item.tool : item.tool === 'project_apply' && item.key !== 'score' ? item.key : undefined;
    if (operationKind) return { tool: 'project_apply', operationKind, description: item.description, schema: { tool: 'aimuse_help', arguments: { topic: 'operation-schemas', operationKind } } };
    const field = item.tool === 'aimuse_help' ? 'topic' : item.tool === 'project_observe' ? 'view' : item.tool === 'export_manage' ? 'kind' : 'action';
    return { tool: item.tool, description: item.description,
      ...(item.tool === 'project_apply' || item.tool === 'trace_replay' ? { field: item.key } : { arguments: { [field]: item.key } }),
      ...('required' in item ? { required: item.required } : {}) };
  });
}

export function findPresets(query: string, offset: number, limit: number) {
  const terms = query.toLowerCase().split(/\s+/);
  return page(BUNDLED_SOUNDFONT.presets.filter(p => terms.every(word => (p.name + (p.bank === 128 ? ' drums kit' : '')).toLowerCase().includes(word))), offset, limit, p => p);
}

const subdivision = z.number().min(1 / 960).max(16).refine(n => Math.abs(n * 960 - Math.round(n * 960)) < 1e-6, 'Use a 960 PPQ beat subdivision.');
export const TransformSchema = z.object({
  target: z.object({ clipId: z.string().min(1).max(240), revision: z.number().int().nonnegative() }).strict(),
  noteIds: z.array(z.string().min(1).max(240)).min(1).max(4096).optional(),
  transpose: z.number().int().min(-127).max(127).optional(),
  quantize: subdivision.optional(), arpeggiate: subdivision.optional(),
  legato: z.literal(true).optional(), humanize: z.number().int().min(0).max(2147483647).optional().describe('Seed for timing and velocity variation.'),
}).strict().refine(value => [value.transpose, value.quantize, value.arpeggiate, value.legato, value.humanize].filter(v => v !== undefined).length === 1,
  'Pick one transform.').describe('Copy target from clips or notes. One of transpose (semitones), quantize or arpeggiate (beats), legato (true), humanize (seed). Omit noteIds for all notes.');

export function transformClip(input: z.infer<typeof TransformSchema>): ProjectOperation {
  const base = { kind: 'midi.semantic' as const, clipId: input.target.clipId, expectedRevision: input.target.revision, noteIds: input.noteIds };
  if (input.transpose !== undefined) return { ...base, action: 'transpose', semitones: input.transpose };
  if (input.quantize !== undefined) return { ...base, action: 'quantize', gridTicks: Math.round(input.quantize * 960) };
  if (input.arpeggiate !== undefined) return { ...base, action: 'arpeggiate', stepTicks: Math.round(input.arpeggiate * 960) };
  if (input.humanize !== undefined) return { ...base, action: 'humanize', seed: input.humanize };
  return { ...base, action: 'legato' };
}
