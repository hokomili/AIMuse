import { describe, expect, it } from 'vitest';
import { createProject, entityBase, type MidiClip, type AudioClip, type MediaAsset } from '@aimuse/core';
import { dawProjectXml } from '../../src/main/dawproject-xml';

describe('DAWproject timing maps', () => {
  it('exports exact beat-domain tempo ramps and steps targeting the transport parameter', () => {
    const project = createProject('song'); const initial = project.tempoEvents[project.tempoOrder[0]]; initial.curve = 'linear'; initial.bpm = 60;
    const later = { ...entityBase('tempo'), tick: 3840, bpm: 180, curve: 'step' as const };
    const last = { ...entityBase('tempo'), tick: 7680, bpm: 100, curve: 'step' as const };
    project.tempoEvents[later.id] = later; project.tempoEvents[last.id] = last; project.tempoOrder = [last.id, initial.id, later.id];
    const result = dawProjectXml(project); const target = result.xml.match(/<Tempo [^>]*id="([^"]+)"/)![1];
    expect(result.xml).toContain(`<Target parameter="${target}"/>`);
    expect(result.xml).toContain('<RealPoint time="0" value="60" interpolation="linear"/>');
    expect(result.xml).toContain('<RealPoint time="4" value="180" interpolation="hold"/>');
    expect(result.xml).toContain('<RealPoint time="8" value="100" interpolation="hold"/>');
    expect(result.xml.indexOf('time="4" value="180"')).toBeLessThan(result.xml.indexOf('time="8" value="100"'));
    expect(result.fallbacks.join(' ')).not.toContain('additional tempo');
  });

  it('retains denominator-aware meter changes and last-authored equal-tick values', () => {
    const project = createProject('song'); const initial = project.timeSignatureEvents[project.timeSignatureOrder[0]];
    const replacement = { ...entityBase('meter'), tick: 0, numerator: 3, denominator: 4 as const };
    const later = { ...entityBase('meter'), tick: 5760, numerator: 6, denominator: 8 as const };
    project.timeSignatureEvents[replacement.id] = replacement; project.timeSignatureEvents[later.id] = later; project.timeSignatureOrder = [initial.id, later.id, replacement.id];
    const result = dawProjectXml(project); const target = result.xml.match(/<TimeSignature [^>]*id="([^"]+)"/)![1];
    expect(result.xml).toContain(`<TimeSignature denominator="4" numerator="3" id="${target}"/>`);
    expect(result.xml).toContain(`<Target parameter="${target}"/>`);
    expect(result.xml).toContain('<TimeSignaturePoint time="0" numerator="3" denominator="4"/>');
    expect(result.xml).toContain('<TimeSignaturePoint time="6" numerator="6" denominator="8"/>');
    expect(result.xml.match(/<TimeSignaturePoint /g)).toHaveLength(2);
  });

  it('uses last-authored equal-tick tempos and does not mutate source ordering', () => {
    const project = createProject('song'); const tempo = { ...entityBase('tempo'), tick: 0, bpm: 75, curve: 'step' as const };
    project.tempoEvents[tempo.id] = tempo; project.tempoOrder.push(tempo.id); const before = structuredClone(project);
    const result = dawProjectXml(project);
    expect(result.xml).toContain('unit="bpm" value="75"'); expect(result.xml.match(/<RealPoint /g)).toHaveLength(1);
    expect(project).toEqual(before);
    const ids = [...result.xml.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]); expect(new Set(ids).size).toBe(ids.length);
    for (const match of result.xml.matchAll(/parameter="([^"]+)"/g)) expect(ids).toContain(match[1]);
  });

  it('writes enabled before passive plug-in state as required by the schema', () => {
    const project = createProject('song'); const track = project.tracks[project.trackOrder[0]];
    const device = { ...entityBase('device'), trackId: track.id, format: 'vst3' as const, pluginId: 'external-fixture', name: 'External & passive', bypassed: false, degraded: false, latencySamples: 0, parameters: {}, stateAssetId: 'state' };
    project.devices[device.id] = device; track.deviceIds.push(device.id);
    const result = dawProjectXml(project);
    expect(result.xml.indexOf('<Enabled ')).toBeLessThan(result.xml.indexOf('<State '));
    expect(result.xml).toContain('External &amp; passive');
  });
});

describe('DAWproject clip preservation and loss reports', () => {
  function midiFixture() {
    const project = createProject('song'); const track = project.tracks[project.trackOrder[0]];
    const note = { ...entityBase('note'), startTick: 120, durationTicks: 240, pitch: 60, channel: 15, velocity: 0.8, releaseVelocity: 0.5, probability: 0 };
    const cc = { ...entityBase('cc'), tick: 240, controller: 11, value: 0.5, channel: 15 };
    const clip: MidiClip = { ...entityBase('clip'), trackId: track.id, kind: 'midi', name: 'Loop & mute', color: '#fff', startTick: 1920, durationTicks: 2400, loopEnabled: true, loopLengthTicks: 960, muted: true, gainDb: -6, fadeIn: { durationTicks: 120, curve: 'linear' }, fadeOut: { durationTicks: 240, curve: 'equal-power' }, notes: { [note.id]: note }, noteOrder: [note.id], controls: { [cc.id]: cc }, controlOrder: [cc.id], pitchBends: {}, pitchBendOrder: [] };
    project.clips[clip.id] = clip; track.clipIds.push(clip.id); return { project, track, clip, note, cc };
  }

  it('retains MIDI loop and mute boundaries while mapping independent CC and reporting probability omissions', () => {
    const { project, note, cc } = midiFixture(); const before = structuredClone(project);
    const result = dawProjectXml(project);
    expect(result.xml).toContain('time="2" duration="2.5" contentTimeUnit="beats" playStart="0" loopStart="0" loopEnd="1" enable="false"');
    expect(result.xml).toContain('fadeTimeUnit="beats" fadeInTime="0.125" fadeOutTime="0.25"');
    expect(result.xml).not.toContain('<Note time=');
    expect(result.xml).toContain(`<Target expression="channelController" channel="${cc.channel}" controller="${cc.controller}"/>`);
    expect(result.omissions.find(item => item.kind === 'midi-controllers')).toBeUndefined();
    expect(result.omissions).toContainEqual(expect.objectContaining({ kind: 'note-probability', data: { notes: [note] } }));
    expect(result.omissions.map(entry => entry.kind)).toEqual(['clip-gain', 'fade-curves', 'note-probability']);
    note.probability = 0.5; expect(dawProjectXml(project).xml).toContain('<Note time="0.125"'); note.probability = 0;
    expect(project).toEqual(before);
    const probabilityData = result.omissions.find(entry => entry.kind === 'note-probability')!.data as { notes: MidiClip['notes'][string][] };
    probabilityData.notes[0].probability = 1; expect(note.probability).toBe(0);
  });

  it('uses full audio-file duration, explicit source end and a cycle-sized loop body', () => {
    const { project, track, clip: base } = midiFixture();
    const asset: MediaAsset = { ...entityBase('asset'), name: 'source.wav', kind: 'audio', mimeType: 'audio/wav', sha256: 'a'.repeat(64), byteLength: 4000, sampleRate: 48000, channels: 2, durationSamples: 480000, storage: 'linked', externalPath: '/private/source.wav', source: 'import' };
    project.assets[asset.id] = asset;
    const clip: AudioClip = { ...base, kind: 'audio', assetId: asset.id, sourceStartSample: 96000, sourceDurationSamples: 48000, reverse: true, transposeSemitones: 3, stretchMode: 'repitch', warpMarkers: [] };
    project.clips[clip.id] = clip; track.kind = 'audio';
    const result = dawProjectXml(project);
    expect(result.xml).toContain('<Clip time="0" duration="1" contentTimeUnit="seconds" playStart="2" playStop="3">');
    expect(result.xml).toContain('<Audio algorithm="repitch" channels="2" duration="10" sampleRate="48000"');
    expect(result.omissions).toContainEqual(expect.objectContaining({ kind: 'audio-transform', data: { reverse: true, transposeSemitones: 3, warpMarkers: [] } }));
    expect(JSON.stringify(result)).not.toContain('/private/source.wav');
    asset.durationSamples = 1000; expect(() => dawProjectXml(project)).toThrow(/source range exceeds/);
    delete asset.durationSamples; expect(() => dawProjectXml(project)).toThrow(/source file duration/);
  });

  it('rejects invalid loop geometry rather than silently exporting an unlooped clip', () => {
    const { project, clip } = midiFixture(); delete clip.loopLengthTicks;
    expect(() => dawProjectXml(project)).toThrow(/positive loop length/);
  });

  it('maps point markers and retains unmapped folder relationships in explicit omission records', () => {
    const { project, track } = midiFixture();
    const marker = { ...entityBase('marker'), tick: 3840, kind: 'marker' as const, name: 'Chorus', color: '#fff' };
    project.markers[marker.id] = marker; project.markerOrder.push(marker.id); track.parentId = project.trackOrder[1];
    const result = dawProjectXml(project);
    expect(result.xml).toContain('<Marker time="4" name="Chorus" color="#fff"/>');
    expect(result.omissions.find(item => item.kind === 'song-structure')).toBeUndefined();
    expect(result.omissions).toContainEqual(expect.objectContaining({ kind: 'track-hierarchy', data: [{ id: track.id, parentId: project.trackOrder[1], childTrackIds: [] }] }));
  });
});
