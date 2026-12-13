import type { AIMuseProject, Clip, EntityBase, ProjectOperation, ProjectTransaction } from '@aimuse/core';
import type { HumanLockRequest } from '../common/contracts';
import { CLIP_CLIPBOARD_MAX_CLIPS, CLIP_CLIPBOARD_MAX_EVENTS, validateClipClipboard, type ClipClipboard, type ClipClipboardContent } from '../common/clip-clipboard';
import { entity, transaction } from './editor-helpers';

const attributionFields = ['id', 'revision', 'createdAt', 'updatedAt', 'createdBy', 'updatedBy'];
const commonFields = ['trackId', 'name', 'color', 'startTick', 'durationTicks', 'muted', 'gainDb', 'fadeIn', 'fadeOut', 'loopEnabled', 'loopLengthTicks', 'takeLaneId'];
const assetFields = ['kind', 'createdAt', 'createdBy', 'sha256', 'byteLength', 'sampleRate', 'channels', 'durationSamples'] as const;
function supportedFields(value: object, fields: readonly string[]): void {
  if (Object.keys(value).some(key => !attributionFields.includes(key) && !fields.includes(key))) throw new Error('This selection has unsupported clip-local fields. Copy supported clips without external relationships.');
}
function ordered<T extends EntityBase, V>(values: Record<string, T>, order: string[], fields: readonly string[], pick: (value: T) => V): V[] {
  if (!values || !Array.isArray(order) || Object.keys(values).length !== order.length || new Set(order).size !== order.length || order.some(id => !Object.hasOwn(values, id) || values[id].id !== id)) throw new Error('Clip events are incomplete. Refresh the project and copy again.');
  return order.map(id => { const value = values[id]; supportedFields(value, fields); return pick(value); });
}

function clipContent(clip: Clip, origin: number): ClipClipboardContent {
  if (clip.takeLaneId !== undefined) throw new Error('Take-lane clips cannot be copied yet. Select clips without take lanes.');
  const base = { trackId: clip.trackId, name: clip.name, color: clip.color, startTick: clip.startTick - origin, durationTicks: clip.durationTicks, muted: clip.muted, gainDb: clip.gainDb, fadeIn: clip.fadeIn, fadeOut: clip.fadeOut, loopEnabled: clip.loopEnabled, ...(clip.loopLengthTicks !== undefined ? { loopLengthTicks: clip.loopLengthTicks } : {}) };
  if (clip.kind === 'midi') {
    supportedFields(clip, [...commonFields, 'kind', 'notes', 'noteOrder', 'controls', 'controlOrder', 'pitchBends', 'pitchBendOrder']);
    return { ...base, kind: 'midi',
      notes: ordered(clip.notes, clip.noteOrder, ['startTick', 'durationTicks', 'pitch', 'velocity', 'releaseVelocity', 'channel', 'probability'], note => ({ startTick: note.startTick, durationTicks: note.durationTicks, pitch: note.pitch, velocity: note.velocity, releaseVelocity: note.releaseVelocity, channel: note.channel, probability: note.probability })),
      controls: ordered(clip.controls, clip.controlOrder, ['tick', 'controller', 'value', 'channel'], event => ({ tick: event.tick, controller: event.controller, value: event.value, channel: event.channel })),
      pitchBends: ordered(clip.pitchBends, clip.pitchBendOrder, ['tick', 'value', 'channel'], event => ({ tick: event.tick, value: event.value, channel: event.channel })),
    };
  }
  if (clip.kind !== 'audio') throw new Error('The complete selection must contain supported MIDI or audio clips.');
  supportedFields(clip, [...commonFields, 'kind', 'assetId', 'sourceStartSample', 'sourceDurationSamples', 'transposeSemitones', 'stretchMode', 'reverse', 'warpMarkers']);
  return { ...base, kind: 'audio', assetId: clip.assetId, sourceStartSample: clip.sourceStartSample, sourceDurationSamples: clip.sourceDurationSamples, transposeSemitones: clip.transposeSemitones, stretchMode: clip.stretchMode, reverse: clip.reverse,
    warpMarkers: clip.warpMarkers.map(marker => { supportedFields(marker, ['sourceSample', 'projectTick']); return { sourceSample: marker.sourceSample, projectTick: marker.projectTick }; }),
  };
}

/** Copy is a detached content snapshot, ordered by each source track's saved clip order. */
export function captureClipClipboard(project: AIMuseProject, ids: readonly string[]): ClipClipboard {
  if (!ids.length || ids.length > CLIP_CLIPBOARD_MAX_CLIPS || new Set(ids).size !== ids.length || ids.some(id => !Object.hasOwn(project.clips, id))) throw new Error('Select a complete set of 1 to 128 clips and copy again.');
  const selected = ids.map(id => project.clips[id]); const trackIds = [...new Set(selected.map(clip => clip.trackId))]; const selectedIds = new Set(ids); const rows: Clip[] = [];
  let eventCount = 0;
  for (const clip of selected) {
    if (!Number.isSafeInteger(clip.startTick) || clip.startTick < 0 || !Number.isSafeInteger(clip.durationTicks) || clip.durationTicks < 1 || !Number.isSafeInteger(clip.startTick + clip.durationTicks)) throw new Error('Selected clip timing is invalid. Refresh and copy again.');
    const orders = clip.kind === 'midi' ? [clip.noteOrder, clip.controlOrder, clip.pitchBendOrder] : clip.kind === 'audio' ? [clip.warpMarkers] : [];
    if (orders.some(order => !Array.isArray(order))) throw new Error('Clip events are incomplete. Refresh and copy again.');
    eventCount += orders.reduce((count, order) => count + order.length, 0); if (eventCount > CLIP_CLIPBOARD_MAX_EVENTS) throw new Error('Copy up to 16,384 clip events at a time.');
  }
  const tracks = trackIds.map(id => {
    if (!Object.hasOwn(project.tracks, id) || project.tracks[id].id !== id) throw new Error('A selected track is missing. Refresh and copy again.'); const track = project.tracks[id];
    for (const clipId of track.clipIds) if (selectedIds.has(clipId)) { const clip = project.clips[clipId]; if (clip.id !== clipId || clip.trackId !== id) throw new Error('Selected track membership changed. Refresh and copy again.'); rows.push(clip); }
    return { id, kind: track.kind, createdAt: track.createdAt, createdBy: track.createdBy };
  });
  if (rows.length !== ids.length || new Set(rows.map(clip => clip.id)).size !== ids.length) throw new Error('Selected clip membership is incomplete. Refresh and copy again.');
  const origin = Math.min(...rows.map(clip => clip.startTick)); const clips = rows.map(clip => clipContent(clip, origin));
  const assets = [...new Set(rows.flatMap(clip => clip.kind === 'audio' ? [clip.assetId] : []))].map(id => {
    if (!Object.hasOwn(project.assets, id) || project.assets[id].id !== id) throw new Error('A selected audio source is missing. Refresh and copy again.'); const asset = project.assets[id];
    return { id, ...Object.fromEntries(assetFields.map(field => [field, asset[field]])) };
  });
  return validateClipClipboard({ format: 'aimuse-arrangement-clips', version: 1, ppq: 960, projectId: project.id, tracks, assets, clips });
}

export interface ClipClipboardPaste { operations: ProjectOperation[]; clipIds: string[]; trackIds: string[]; startTick: number; endTick: number }

export interface ClipClipboardCut {
  phrase: ClipClipboard; edit: ProjectTransaction; request: HumanLockRequest;
  members: Array<{ clipId: string; trackId: string; revision: number; kind: Clip['kind']; createdAt: string; createdBy: string }>;
}

/** Capture Copy and the complete deletion together; confirmation must precede this edit. */
export function prepareClipClipboardCut(project: AIMuseProject, ids: readonly string[]): ClipClipboardCut {
  const phrase = captureClipClipboard(project, ids);
  const members = ids.map(id => { const clip = project.clips[id]; return { clipId: id, trackId: clip.trackId, revision: clip.revision, kind: clip.kind, createdAt: clip.createdAt, createdBy: clip.createdBy }; });
  if (members.some(member => !Number.isSafeInteger(member.revision) || member.revision < 0)) throw new Error('Selected clip revisions are invalid. Refresh and copy again.');
  const trackIds = [...new Set(members.map(member => member.trackId))];
  return { phrase, members, edit: transaction(project, `Cut ${members.length} selected clips`, members.map(member => ({ kind: 'clip.delete', clipId: member.clipId, expectedRevision: member.revision }))), request: { projectId: project.id, entityIds: [...ids], range: { ...(trackIds.length === 1 ? { trackId: trackIds[0] } : {}), startTick: Math.min(...ids.map(id => project.clips[id].startTick)), endTick: Math.max(...ids.map(id => project.clips[id].startTick + project.clips[id].durationTicks)) } } };
}
export function clipClipboardCutCurrent(project: AIMuseProject, plan: ClipClipboardCut): boolean {
  return project.id === plan.edit.projectId && plan.members.every(member => { const clip = Object.hasOwn(project.clips, member.clipId) ? project.clips[member.clipId] : undefined; return clip && Object.hasOwn(project.tracks, member.trackId) && clip.trackId === member.trackId && clip.revision === member.revision && clip.kind === member.kind && clip.createdAt === member.createdAt && clip.createdBy === member.createdBy; });
}

/** Destination editing keeps the draft's fresh IDs and first captured reference guards. */
export function placeClipClipboardPaste(template: ClipClipboardPaste, destinationTick: number): ClipClipboardPaste {
  if (template.startTick !== 0 || !Number.isSafeInteger(destinationTick) || destinationTick < 0 || !Number.isSafeInteger(destinationTick + template.endTick) || template.operations.some(operation => operation.kind !== 'clip.add' || !Number.isSafeInteger(destinationTick + operation.clip.startTick + operation.clip.durationTicks))) throw new Error('Enter a whole nonnegative Paste tick that fits every copied clip.');
  return { ...template, startTick: destinationTick, endTick: destinationTick + template.endTick, operations: template.operations.map(operation => { if (operation.kind !== 'clip.add') throw new Error('Invalid Paste draft.'); return { ...operation, clip: { ...operation.clip, startTick: destinationTick + operation.clip.startTick } }; }) };
}
export function clipClipboardPasteReferencesCurrent(project: AIMuseProject, paste: ClipClipboardPaste): boolean {
  return paste.operations.every(operation => {
    if (operation.kind !== 'clip.add' || !operation.expectedTrackReference) return false;
    const track = Object.hasOwn(project.tracks, operation.clip.trackId) ? project.tracks[operation.clip.trackId] : undefined; const target = operation.expectedTrackReference;
    if (!track || (['revision', 'kind', 'createdAt', 'createdBy'] as const).some(field => track[field] !== target[field])) return false;
    if (operation.clip.kind !== 'audio') return true;
    const asset = Object.hasOwn(project.assets, operation.clip.assetId) ? project.assets[operation.clip.assetId] : undefined; const source = operation.expectedAssetReference;
    return Boolean(asset && source && (['revision', ...assetFields] as const).every(field => asset[field] === source[field]));
  });
}

/** Foreign snapshots need an explicit destination; only one complete MIDI source track is supported. */
export function clipClipboardNeedsTrackChoice(projectId: string, value: unknown): boolean {
  const phrase = validateClipClipboard(value);
  if (phrase.projectId === projectId) return false;
  if (phrase.tracks.length !== 1 || phrase.assets.length !== 0 || phrase.clips.some(clip => clip.kind !== 'midi')) throw new Error('Cross-project Paste supports MIDI clips from one source track only. Copy that complete MIDI selection again.');
  return true;
}

/** Originals may be absent after Cut. Explicit foreign MIDI mapping uses destination-owned guards. */
export function buildClipClipboardPaste(project: AIMuseProject, value: unknown, destinationTick: number, destinationTrackId?: string): ClipClipboardPaste {
  const phrase = validateClipClipboard(value);
  const crossProject = clipClipboardNeedsTrackChoice(project.id, phrase);
  if (crossProject && destinationTrackId === undefined) throw new Error('Choose an existing MIDI or instrument destination track for cross-project Paste.');
  if (!crossProject && destinationTrackId !== undefined) throw new Error('Same-project Paste keeps the original tracks.');
  if (!Number.isSafeInteger(destinationTick) || destinationTick < 0 || phrase.clips.some(clip => !Number.isSafeInteger(destinationTick + clip.startTick + clip.durationTicks))) throw new Error('Choose an exact nonnegative Paste tick that fits every clip.');
  const destination = crossProject && typeof destinationTrackId === 'string' && Object.hasOwn(project.tracks, destinationTrackId) ? project.tracks[destinationTrackId] : undefined;
  if (crossProject && (!destination || destination.id !== destinationTrackId || !['midi', 'instrument'].includes(destination.kind) || !Number.isSafeInteger(destination.revision) || destination.revision < 0 || typeof destination.createdAt !== 'string' || !destination.createdAt || typeof destination.createdBy !== 'string' || !destination.createdBy)) throw new Error('The chosen MIDI destination is unavailable or changed. Read the clipboard again.');
  const tracks = destination ? new Map([[destination.id, { revision: destination.revision, kind: destination.kind, createdAt: destination.createdAt, createdBy: destination.createdBy }]]) : new Map(phrase.tracks.map(reference => {
    const track = Object.hasOwn(project.tracks, reference.id) ? project.tracks[reference.id] : undefined;
    if (!track || !Number.isSafeInteger(track.revision) || track.revision < 0 || track.kind !== reference.kind || track.createdAt !== reference.createdAt || track.createdBy !== reference.createdBy) throw new Error('A copied track is unavailable or changed. Copy the clips again.');
    return [reference.id, { revision: track.revision, kind: track.kind, createdAt: track.createdAt, createdBy: track.createdBy }] as const;
  }));
  const assets = new Map(phrase.assets.map(reference => {
    const asset = Object.hasOwn(project.assets, reference.id) ? project.assets[reference.id] : undefined;
    if (!asset || !Number.isSafeInteger(asset.revision) || asset.revision < 0 || assetFields.some(field => asset[field] !== reference[field])) throw new Error('A copied audio source is unavailable or changed. Copy the clips again.');
    const { kind, createdAt, createdBy, sha256, byteLength, sampleRate, channels, durationSamples } = reference; return [reference.id, { revision: asset.revision, kind, createdAt, createdBy, sha256, byteLength, sampleRate, channels, durationSamples }] as const;
  }));
  const operations: ProjectOperation[] = phrase.clips.map(content => {
    let clip: Clip;
    if (content.kind === 'midi') {
      const { notes, controls, pitchBends, ...base } = content; const nextNotes = notes.map(note => ({ ...entity('note'), ...note })); const nextControls = controls.map(event => ({ ...entity('control'), ...event })); const nextBends = pitchBends.map(event => ({ ...entity('bend'), ...event }));
      clip = { ...base, ...entity('clip'), trackId: destination?.id ?? content.trackId, startTick: destinationTick + content.startTick, notes: Object.fromEntries(nextNotes.map(note => [note.id, note])), noteOrder: nextNotes.map(note => note.id), controls: Object.fromEntries(nextControls.map(event => [event.id, event])), controlOrder: nextControls.map(event => event.id), pitchBends: Object.fromEntries(nextBends.map(event => [event.id, event])), pitchBendOrder: nextBends.map(event => event.id) };
    } else clip = { ...content, ...entity('clip'), startTick: destinationTick + content.startTick, warpMarkers: content.warpMarkers.map(marker => ({ ...entity('warp'), ...marker })) };
    return { kind: 'clip.add', clip, expectedTrackReference: tracks.get(clip.trackId)!, ...(clip.kind === 'audio' ? { expectedAssetReference: assets.get(clip.assetId)! } : {}) };
  });
  return { operations, clipIds: operations.map(operation => (operation as Extract<ProjectOperation, { kind: 'clip.add' }>).clip.id), trackIds: [...tracks.keys()], startTick: destinationTick, endTick: Math.max(...phrase.clips.map(clip => destinationTick + clip.startTick + clip.durationTicks)) };
}
