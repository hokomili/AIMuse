import type { AIMuseProject, MidiClip, ProjectTransaction } from '@aimuse/core';
import type { MidiNoteClipboard } from '../common/midi-note-clipboard';
import { transaction, type UiEditOptions } from './editor-helpers';
import { captureNotePhrase, clipboardFromPhrase } from './midi-note-duplication';
import { deleteNoteGroup } from './midi-note-group';

export interface NoteCutPlan { ids: string[]; phrase: MidiNoteClipboard; edit: ProjectTransaction }
export type NoteCutResult = { status: 'cut' } | { status: 'copy-failed'; error: string } | { status: 'copied'; reason: 'cancelled' | 'rejected' | 'failed'; error?: string };

export function prepareNoteCut(project: AIMuseProject, clip: MidiClip, ids: string[]): NoteCutPlan {
  return { ids: [...ids], phrase: clipboardFromPhrase(captureNotePhrase(clip, ids)), edit: transaction(project, 'Cut MIDI notes', deleteNoteGroup(clip, ids)) };
}

/** Clipboard and canonical history are separate effects; never delete before copy succeeds. */
export async function performNoteCut(plan: NoteCutPlan, actions: {
  write(phrase: MidiNoteClipboard): Promise<{ ok: true } | { ok: false; error: string }>;
  mayDelete(): boolean;
  apply(edit: ProjectTransaction, options?: UiEditOptions): Promise<boolean>;
}): Promise<NoteCutResult> {
  try {
    const result = await actions.write(plan.phrase);
    if (!result.ok) return { status: 'copy-failed', error: result.error };
  } catch (cause) { return { status: 'copy-failed', error: cause instanceof Error ? cause.message : 'Clipboard access failed.' }; }
  if (!actions.mayDelete()) return { status: 'copied', reason: 'cancelled' };
  try { return await actions.apply(plan.edit, { preserveRevisions: true }) ? { status: 'cut' } : { status: 'copied', reason: 'rejected' }; }
  catch (cause) { return { status: 'copied', reason: 'failed', error: cause instanceof Error ? cause.message : 'Deletion failed.' }; }
}
