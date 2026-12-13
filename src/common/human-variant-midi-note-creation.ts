import type { AIMuseProject } from '@aimuse/core';
import { buildHumanVariantMidiClipCreationContext } from './human-variant-midi-clip-creation';
import { HumanVariantMidiNoteCreationContextSchema, type HumanVariantMidiNoteCreationContext } from './human-variants';

/** Complete detached MIDI content after descriptor, graph and owner validation. */
export function buildHumanVariantMidiNoteCreationContext(project: AIMuseProject): HumanVariantMidiNoteCreationContext | undefined {
  const originals = buildHumanVariantMidiClipCreationContext(project);
  if (!originals) return undefined;
  const clips = [];
  for (const original of originals.clips) {
    const clip = project.clips[original.clipId];
    if (clip.kind !== 'midi') continue;
    for (const [record, order] of [[clip.notes, clip.noteOrder], [clip.controls, clip.controlOrder], [clip.pitchBends, clip.pitchBendOrder]] as const) {
      const entries = Object.entries(record);
      if (entries.some(([id, value]) => value.id !== id) || entries.length !== order.length || new Set(order).size !== order.length || order.some(id => !Object.hasOwn(record, id))) return undefined;
    }
    clips.push({ original, createdBy: clip.createdBy, updatedAt: clip.updatedAt, updatedBy: clip.updatedBy,
      color: clip.color, muted: clip.muted, gainDb: clip.gainDb, fadeIn: { ...clip.fadeIn }, fadeOut: { ...clip.fadeOut },
      loopEnabled: clip.loopEnabled, loopLengthTicks: clip.loopLengthTicks ?? null,
      notes: Object.values(clip.notes).map(note => ({ ...note })), noteOrder: [...clip.noteOrder],
      controls: Object.values(clip.controls).map(control => ({ ...control })), controlOrder: [...clip.controlOrder],
      pitchBends: Object.values(clip.pitchBends).map(bend => ({ ...bend })), pitchBendOrder: [...clip.pitchBendOrder] });
  }
  const parsed = HumanVariantMidiNoteCreationContextSchema.safeParse({ originals, clips });
  return parsed.success ? parsed.data : undefined;
}
