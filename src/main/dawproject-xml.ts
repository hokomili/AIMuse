import { version as applicationVersion } from '../../package.json';
import { dawAudioPath } from './dawproject-paths';
import { dawProjectTracks, dawTrackStructure } from './dawproject-tracks';
import { dawMidiControlPairs, dawMidiControls } from './dawproject-midi-controls';
import { dawMidiBendBlockedChannels, dawMidiBends, type DawMidiBendTransfer } from './dawproject-pitch-bends';
import { dawProjectSends } from './dawproject-sends';
import { dawDeviceXml } from './dawproject-devices';
import { orderedAutomationPoints, sortedTempoEvents, sortedMeterEvents, trackAutomationValue, type AIMuseProject, type AutomationLane, type Id, type TempoEvent, type TimeSignatureEvent, type Clip, type MidiClip } from '@aimuse/core';

function xml(value: string): string { return value.replace(/[&<>"']/g, (match) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[match]!); }

export interface DawProjectOmission { kind: string; sourceId: string; description: string; data: unknown }

export function dawProjectXml(project: AIMuseProject): { xml: string; fallbacks: string[]; omissions: DawProjectOmission[]; midiPitchBends?: DawMidiBendTransfer[] } {
  const tracks = dawProjectTracks(project);
  const midiClips = new Map(tracks.map(track => [track.id, track.clipIds.map(clipId => project.clips[clipId]).filter((clip): clip is MidiClip => clip?.kind === 'midi')]));
  const controllerPairs = new Map(tracks.map(track => [track.id, dawMidiControlPairs(midiClips.get(track.id)!)]));
  const bendBlockedChannels = new Map(tracks.map(track => [track.id, dawMidiBendBlockedChannels(midiClips.get(track.id)!)]));
  let counter = 0; const id = (): string => `id${counter++}`; const objectIds = new Map<Id, string>(); for (const track of tracks) objectIds.set(track.id, id()); const master = Object.values(project.tracks).find((track) => track.kind === 'master')!; const channelIds = new Map<Id, string>(); for (const track of tracks) channelIds.set(track.id, id()); const fallbacks: string[] = [];
  const omissions: DawProjectOmission[] = [];
  const midiPitchBends: DawMidiBendTransfer[] = [];
  const omit = (kind: string, sourceId: string, description: string, data: unknown): void => {
    fallbacks.push(description); omissions.push({ kind, sourceId, description, data: structuredClone(data) });
  };
  type TrackParameter = 'gainDb' | 'pan';
  const active = new Map<Id, Partial<Record<TrackParameter, AutomationLane[]>>>();
  const automation = new Map<Id, Partial<Record<TrackParameter, AutomationLane>>>();
  const omitLane = (lane: AutomationLane, reason: string) => omit('automation', lane.id, `${project.tracks[lane.trackId]?.name ?? lane.trackId}: ${reason}; the complete lane is retained in fallback-report.json.`, lane);
  for (const lane of Object.values(project.automationLanes)) {
    if (lane.target.kind === 'device') { omitLane(lane, 'device automation is not mapped'); continue; }
    if (lane.bypassed === true) { omitLane(lane, 'bypassed automation is not activated in the export'); continue; }
    if (!lane.pointOrder.length) { omitLane(lane, 'empty automation has no playback timeline'); continue; }
    if (!objectIds.has(lane.trackId) || project.tracks[lane.trackId].kind === 'folder') { omitLane(lane, 'folder automation or an unavailable track is not mapped'); continue; }
    const group = active.get(lane.trackId) ?? {}; const parameter = lane.target.parameter;
    (group[parameter] ??= []).push(lane); active.set(lane.trackId, group);
  }
  for (const [trackId, group] of active) {
    const mapped: Partial<Record<TrackParameter, AutomationLane>> = {};
    for (const parameter of ['gainDb', 'pan'] as const) {
      const lanes = group[parameter]; if (!lanes) continue;
      if (lanes.length > 1) { for (const lane of lanes) omitLane(lane, `multiple active lanes target ${parameter}; no lane is chosen implicitly`); continue; }
      const lane = lanes[0];
      if (Object.values(lane.points).some(point => point.curve === 'bezier')) { omitLane(lane, 'Bezier automation is not mapped to hold/linear DAWproject points'); continue; }
      mapped[parameter] = lane;
    }
    automation.set(trackId, mapped);
  }
  const parameterIds = new Map(tracks.map(track => [track.id, { gainDb: id(), pan: id() }]));
  const sends = dawProjectSends(project, channelIds, id, (send, reason) => omit('send-routing', send.id, `Send ${send.id}: ${reason}; the complete original route is retained in fallback-report.json.`, send));
  const trackRecords = new Map(tracks.map((track) => { const parameters = parameterIds.get(track.id)!; const contentType = track.kind === 'instrument' || track.kind === 'midi' ? 'notes' : track.kind === 'folder' ? 'tracks' : 'audio'; const destination = track.kind === 'master' ? '' : ` destination="${channelIds.get(track.routing.outputTrackId ?? master.id)}"`; const devices = track.deviceIds.map(deviceId => dawDeviceXml(project.devices[deviceId], track, xml, id, omit)).join(''); return [track.id, `<Track contentType="${contentType}" loaded="true" id="${objectIds.get(track.id)}" name="${xml(track.name)}" color="${xml(track.color)}"><Channel audioChannels="2"${destination} role="${track.kind === 'master' ? 'master' : 'regular'}" solo="${track.solo}" id="${channelIds.get(track.id)}"><Devices>${devices}</Devices><Mute value="${track.mute}" id="${id()}" name="Mute"/><Pan max="1" min="0" unit="normalized" value="${(track.pan + 1) / 2}" id="${parameters.pan}" name="Pan"/>${sends.has(track.id) ? `<Sends>${sends.get(track.id)}</Sends>` : ''}${automation.get(track.id)?.gainDb ? `<Volume max="24" min="-120" unit="decibel" value="${track.gainDb}" id="${parameters.gainDb}" name="Volume"/>` : `<Volume max="${10 ** (24 / 20)}" min="0" unit="linear" value="${10 ** (track.gainDb / 20)}" id="${parameters.gainDb}" name="Volume"/>`}</Channel></Track>`] as const; }));
  const { xml: trackXml, mapped: hierarchyMapped } = dawTrackStructure(project, trackRecords);
  const cueAssets = new Set<Id>();
  const clipXml = (clip: Clip, pairs?: ReadonlySet<string>, blockedBends?: ReadonlySet<number>): string => {
    const ppq = project.settings.ppq;
    if (clip.loopEnabled && (!clip.loopLengthTicks || !Number.isSafeInteger(clip.loopLengthTicks) || clip.loopLengthTicks < 0)) throw new Error(`${clip.name}: DAWproject export requires a positive loop length.`);
    const length = clip.loopEnabled ? clip.loopLengthTicks! : clip.durationTicks;
    const loop = clip.loopEnabled ? ` loopStart="0" loopEnd="${length / ppq}"` : '';
    const attributes = `time="${clip.startTick / ppq}" duration="${clip.durationTicks / ppq}" contentTimeUnit="beats" playStart="0"${loop} enable="${!clip.muted}" fadeTimeUnit="beats" fadeInTime="${clip.fadeIn.durationTicks / ppq}" fadeOutTime="${clip.fadeOut.durationTicks / ppq}" name="${xml(clip.name)}"`;
    if (clip.gainDb) omit('clip-gain', clip.id, `${clip.name}: clip gain is not mapped to DAWproject; its value is retained in fallback-report.json.`, { gainDb: clip.gainDb });
    if (clip.fadeIn.durationTicks || clip.fadeOut.durationTicks) omit('fade-curves', clip.id, `${clip.name}: fade durations are exported; exact fade curves require manual recreation.`, { fadeIn: clip.fadeIn, fadeOut: clip.fadeOut });
    if (clip.kind === 'midi') {
      const controllers = dawMidiControls(clip, ppq, id, pairs);
      const bends = dawMidiBends(clip, ppq, id, blockedBends);
      if (bends.transfer) { midiPitchBends.push(bends.transfer); fallbacks.push(bends.transfer.description); }
      if (controllers.controlOrder.length || bends.pitchBendOrder.length) omit('midi-controllers', clip.id, `${clip.name}: sequence-dependent or unsupported MIDI controllers, coarse/fine partners on the same track/channel, and bends withheld by parameter/state controllers are not mapped to DAWproject; their original clip-relative events and order are retained in fallback-report.json.`, { controls: controllers.controls, controlOrder: controllers.controlOrder, pitchBends: bends.pitchBends, pitchBendOrder: bends.pitchBendOrder });
      const probabilistic = Object.values(clip.notes).filter(note => note.probability !== 1);
      if (probabilistic.length) omit('note-probability', clip.id, `${clip.name}: note probability is not supported by this DAWproject export; zero-probability notes are omitted and other notes play on every repeat.`, { notes: probabilistic });
      if (clip.loopEnabled) fallbacks.push(`${clip.name}: loop boundaries are exported; note release and controller-reset behavior require verification in the receiving DAW.`);
      const notes = clip.noteOrder.map(noteId => clip.notes[noteId]).filter(note => note.probability > 0 && note.velocity > 0).map(note => `<Note time="${note.startTick / ppq}" duration="${note.durationTicks / ppq}" channel="${note.channel}" key="${note.pitch}" vel="${note.velocity}" rel="${note.releaseVelocity}"/>`).join('');
      const noteTimeline = `<Notes timeUnit="beats" id="${id()}">${notes}</Notes>`;
      const expressions = controllers.points + bends.points;
      return `<Clip ${attributes}>${expressions ? `<Lanes timeUnit="beats" id="${id()}">${noteTimeline}${expressions}</Lanes>` : noteTimeline}</Clip>`;
    }
    const asset = project.assets[clip.assetId];
    if (!asset) throw new Error(`${clip.name}: DAWproject source asset is missing.`);
    const sampleRate = asset.sampleRate ?? project.settings.sampleRate;
    const mediaPath = dawAudioPath(asset);
    const sourceEnd = clip.sourceStartSample + clip.sourceDurationSamples;
    if (asset.durationSamples === undefined) throw new Error(`${clip.name}: DAWproject requires the source file duration.`);
    if (sourceEnd > asset.durationSamples) throw new Error(`${clip.name}: source range exceeds the audio file duration.`);
    if (asset.sampleCues?.length && !cueAssets.has(asset.id)) {
      cueAssets.add(asset.id);
      omit('source-cues', asset.id, `${asset.name}: project source cues are not mapped to DAWproject; original WAV bytes/annotations remain and current project cue metadata is retained in fallback-report.json.`, { assetId: asset.id, archivePath: mediaPath, sha256: asset.sha256, byteLength: asset.byteLength, mimeType: asset.mimeType, durationSamples: asset.durationSamples, ...(asset.sampleRate !== undefined ? { sampleRate: asset.sampleRate } : {}), sampleCues: asset.sampleCues });
    }
    if (clip.reverse || clip.transposeSemitones || clip.warpMarkers.length) omit('audio-transform', clip.id, `${clip.name}: reverse, transpose and warp processing are not mapped; transform values are retained in fallback-report.json.`, { reverse: clip.reverse, transposeSemitones: clip.transposeSemitones, warpMarkers: clip.warpMarkers });
    fallbacks.push(`${clip.name}: audio stretch/repitch algorithm and timeline fit require verification in the receiving DAW.`);
    return `<Clip ${attributes}><Clips timeUnit="beats" id="${id()}"><Clip time="0" duration="${length / ppq}" contentTimeUnit="seconds" playStart="${clip.sourceStartSample / sampleRate}" playStop="${sourceEnd / sampleRate}"><Audio algorithm="${clip.stretchMode}" channels="${asset.channels ?? 2}" duration="${asset.durationSamples / sampleRate}" sampleRate="${sampleRate}" id="${id()}"><File path="${xml(mediaPath)}"/></Audio></Clip></Clips></Clip>`;
  };
  const lanes = tracks.map(track => {
    const clips = track.clipIds.map(clipId => project.clips[clipId]).filter(Boolean).map(clip => clipXml(clip, controllerPairs.get(track.id), bendBlockedChannels.get(track.id))).join('');
    const pointsXml = (['gainDb', 'pan'] as const).map(parameter => {
      const lane = automation.get(track.id)?.[parameter]; if (!lane) return '';
      const points = orderedAutomationPoints(lane).filter((point, index, all) => all[index + 1]?.tick !== point.tick);
      const value = (normalized: number) => parameter === 'gainDb' ? trackAutomationValue(parameter, normalized) : normalized;
      const origin = points[0].tick > 0 ? `<RealPoint time="0" value="${parameter === 'gainDb' ? track.gainDb : (track.pan + 1) / 2}" interpolation="hold"/>` : '';
      return `<Points timeUnit="beats" unit="${parameter === 'gainDb' ? 'decibel' : 'normalized'}" id="${id()}" name="${parameter === 'gainDb' ? 'Volume' : 'Pan'} automation"><Target parameter="${parameterIds.get(track.id)![parameter]}"/>${origin}${points.map(point => `<RealPoint time="${point.tick / project.settings.ppq}" value="${value(point.value)}" interpolation="${point.curve}"/>`).join('')}</Points>`;
    }).join('');
    return `<Lanes track="${objectIds.get(track.id)}" id="${id()}"><Clips id="${id()}">${clips}</Clips>${pointsXml}</Lanes>`;
  }).join('');
  const points = project.markerOrder.map(markerId => project.markers[markerId]).filter(marker => marker.endTick === undefined);
  const markerXml = points.length ? `<Markers timeUnit="beats" id="${id()}">${points.map(marker => `<Marker time="${marker.tick / project.settings.ppq}" name="${xml(marker.name)}" color="${xml(marker.color)}"/>`).join('')}</Markers>` : '';
  for (const marker of points) if (marker.kind !== 'marker') omit('marker-kind', marker.id, `${marker.name}: point position/name/color are exported; the original ${marker.kind} kind is not represented by DAWproject's generic Marker and is retained in fallback-report.json.`, marker);
  const rangedMarkers = Object.fromEntries(Object.entries(project.markers).filter(([, marker]) => marker.endTick !== undefined));
  const rangedOrder = project.markerOrder.filter(markerId => Object.hasOwn(rangedMarkers, markerId));
  if (rangedOrder.length || project.sectionOrder.length) omit('song-structure', project.id, 'Ranged markers and song sections are not mapped; their complete original records and order are retained in fallback-report.json.', { markers: rangedMarkers, markerOrder: rangedOrder, sections: project.sections, sectionOrder: project.sectionOrder });
  const hierarchy = Object.values(project.tracks).filter(track => track.parentId || track.childTrackIds.length).map(track => ({ id: track.id, parentId: track.parentId, childTrackIds: track.childTrackIds }));
  if (hierarchy.length && !hierarchyMapped) omit('track-hierarchy', project.id, 'Track hierarchy is incomplete or ambiguous; the flattened export retains original parent/child relationships in fallback-report.json.', hierarchy);
  const compPlayback = Object.values(project.tracks).filter(track => track.compPlaybackEnabled !== undefined).map(track => ({ trackId: track.id, enabled: track.compPlaybackEnabled }));
  if (Object.keys(project.takeLanes).length || Object.keys(project.compSegments).length || compPlayback.length) omit('takes', project.id, 'Take-lane selection and audio comp playback are not mapped; mode flags and selection records are retained in fallback-report.json. Retained overlapping clips may require manual selection after import and do not reproduce comp sound.', { takeLanes: project.takeLanes, compSegments: project.compSegments, compPlayback });
  if (Object.keys(project.sidechains).length) fallbacks.push('Sidechains require manual verification after import.'); if (Object.keys(project.provenance).length) fallbacks.push('Legacy generation provenance is passively preserved in fallback-report.json, not the DAWproject core schema.');
  const tempos: Array<Pick<TempoEvent, 'tick' | 'bpm' | 'curve'>> = sortedTempoEvents(project).filter((event, index, all) => all[index + 1]?.tick !== event.tick);
  const meters: Array<Pick<TimeSignatureEvent, 'tick' | 'numerator' | 'denominator'>> = sortedMeterEvents(project).filter((event, index, all) => all[index + 1]?.tick !== event.tick);
  if (!tempos.length || tempos[0].tick > 0) tempos.unshift({ tick: 0, bpm: 120, curve: 'step' });
  if (!meters.length || meters[0].tick > 0) meters.unshift({ tick: 0, numerator: 4, denominator: 4 });
  const tempoId = id(); const meterId = id(); const ppq = project.settings.ppq;
  // DAWproject Points use interpolation on the segment starting at each point.
  const tempoAutomation = `<TempoAutomation timeUnit="beats" unit="bpm" id="${id()}"><Target parameter="${tempoId}"/>${tempos.map(event => `<RealPoint time="${event.tick / ppq}" value="${event.bpm}" interpolation="${event.curve === 'linear' ? 'linear' : 'hold'}"/>`).join('')}</TempoAutomation>`;
  const meterAutomation = `<TimeSignatureAutomation timeUnit="beats" id="${id()}"><Target parameter="${meterId}"/>${meters.map(event => `<TimeSignaturePoint time="${event.tick / ppq}" numerator="${event.numerator}" denominator="${event.denominator}"/>`).join('')}</TimeSignatureAutomation>`;
  const tempo = tempos[0]; const meter = meters[0];
  return { xml: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Project version="1.0"><Application name="AIMuse" version="${xml(applicationVersion)}"/><Transport><Tempo max="400" min="20" unit="bpm" value="${tempo.bpm}" id="${tempoId}" name="Tempo"/><TimeSignature denominator="${meter.denominator}" numerator="${meter.numerator}" id="${meterId}"/></Transport><Structure>${trackXml}</Structure><Arrangement id="${id()}"><Lanes timeUnit="beats" id="${id()}">${lanes}</Lanes>${markerXml}${tempoAutomation}${meterAutomation}</Arrangement><Scenes/></Project>`, fallbacks, omissions, ...(midiPitchBends.length ? { midiPitchBends } : {}) };
}
