import type { AIMuseProject, AutomationLane, ProjectTransaction } from '@aimuse/core';
import type { AutomationClipboard } from '../common/automation-clipboard';
import { transaction, type UiEditOptions } from './editor-helpers';
import { automationClipboardFromSelection } from './automation-duplication';
import { automationPointsDelete } from './automation-groups';
import { automationParameter, guardAutomationDevice } from './automation-parameter';

export interface AutomationCutPlan { ids: string[]; phrase: AutomationClipboard; edit: ProjectTransaction }
export type AutomationCutResult = { status: 'cut' } | { status: 'copy-failed'; error: string } | { status: 'copied'; reason: 'cancelled' | 'rejected' | 'failed'; error?: string };

export function prepareAutomationCut(project: AIMuseProject, lane: AutomationLane, ids: string[]): AutomationCutPlan {
  const phrase = automationClipboardFromSelection(lane, ids, project);
  const edit = transaction(project, 'Cut automation points', automationPointsDelete(lane, ids));
  const parameter = automationParameter(project, lane.trackId, lane.target);
  return { ids: [...ids], phrase, edit: parameter ? guardAutomationDevice(edit, parameter) : edit };
}

/** Clipboard and canonical history are independent effects. Never delete before copying succeeds. */
export async function performAutomationCut(plan: AutomationCutPlan, actions: {
  write(phrase: AutomationClipboard): Promise<{ ok: true } | { ok: false; error: string }>;
  mayDelete(): boolean;
  apply(edit: ProjectTransaction, options?: UiEditOptions): Promise<boolean>;
}): Promise<AutomationCutResult> {
  try {
    const result = await actions.write(plan.phrase);
    if (!result.ok) return { status: 'copy-failed', error: result.error };
  } catch (cause) { return { status: 'copy-failed', error: cause instanceof Error ? cause.message : 'Clipboard access failed.' }; }
  if (!actions.mayDelete()) return { status: 'copied', reason: 'cancelled' };
  try { return await actions.apply(plan.edit, { preserveRevisions: true }) ? { status: 'cut' } : { status: 'copied', reason: 'rejected' }; }
  catch (cause) { return { status: 'copied', reason: 'failed', error: cause instanceof Error ? cause.message : 'Deletion failed.' }; }
}
