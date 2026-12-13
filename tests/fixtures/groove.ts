import { AIMuseProjectSchema, createProject, HUMAN_ACTOR } from '@aimuse/core';
import { makeMidiClip, makeNote } from '../../src/renderer/editor-helpers';
import type { GrooveSeed } from '../renderer-browser/midi-groove-harness';

export const invalidGrooveFields = [
  ['Groove grid ticks','240.5','positive safe integer'],
  ['Groove grid ticks','9007199254740992','positive safe integer'],
  ['Groove offsets ticks','40','2–64 signed'],
  ['Groove offsets ticks','0,,40','2–64 signed'],
  ['Groove offsets ticks','0,1.5','2–64 signed'],
  ['Groove offsets ticks',Array.from({ length:65 }, () => '1').join(','),'2–64 signed'],
  ['Groove strength','1.01','Strength from 0 to 1'],
  ['Groove strength','NaN','Strength from 0 to 1'],
  ['Groove strength',' ','Strength from 0 to 1'],
] as const;

export function seed(count = 5, long = false): GrooveSeed {
  const project = createProject('song', 'Groove source fixture'), track = project.tracks[project.trackOrder[0]];
  const clip = makeMidiClip(track.id, 7321, long ? ('Authored arrangement clip · '.repeat(12)).slice(0,200) : 'Off-grid phrase');
  clip.id = long ? ('groove-clip-' + 'long-identity-'.repeat(17)).slice(0,240) : 'groove-clip';
  clip.durationTicks = count > 5 ? 2_000_000 : 960; clip.loopEnabled = true; clip.loopLengthTicks = 720;
  for (let i = 0; i < count; i++) {
    const note = makeNote(i < 5 ? [0, 240, 480, 250, 901][i] : i * 240, 60 + i % 12, 120, 0.7);
    note.id = long ? String(i) + '-' + 'long-note-identity-'.repeat(12) : 'note-' + i;
    note.channel = i % 3; note.releaseVelocity = 0.37; note.probability = 0.83;
    clip.notes[note.id] = note; clip.noteOrder.push(note.id);
  }
  clip.controls.cc = { id: 'cc', revision: 0, createdAt: project.createdAt, updatedAt: project.updatedAt, createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id, tick: 300, controller: 64, value: 0.4, channel: 0 }; clip.controlOrder.push('cc');
  clip.pitchBends.bend = { id: 'bend', revision: 0, createdAt: project.createdAt, updatedAt: project.updatedAt, createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id, tick: 400, value: -0.25, channel: 0 }; clip.pitchBendOrder.push('bend');
  project.clips[clip.id] = clip; track.clipIds.push(clip.id);
  AIMuseProjectSchema.parse(project);
  return { project, clipId: clip.id, selection: count ? [clip.noteOrder[Math.min(3, count - 1)], ...(count > 1 ? [clip.noteOrder[1], clip.noteOrder[0]] : [])] : [] };
}
