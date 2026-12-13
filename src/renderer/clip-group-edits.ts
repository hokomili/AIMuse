import type { AIMuseProject, ProjectOperation } from '@aimuse/core';
import type { HumanLockRequest } from '../common/contracts';
import { clipMembersSelection } from './clip-selection';

/** Matches the existing canonical transaction operation bound; group edits never truncate. */
export const MAX_CLIP_GROUP_EDIT_COUNT = 512;

export interface ClipGroupMember { clipId: string; trackId: string; revision: number }
export interface ClipGroupCapture { members: ClipGroupMember[]; request: HumanLockRequest & { entityIds: string[]; range: NonNullable<HumanLockRequest['range']> } }
export interface ClipGroupEdit extends ClipGroupCapture { operations: ProjectOperation[] }
export interface ClipMovementSubject extends ClipGroupEdit { offsetTicks: number }
export interface ClipTrimSubject extends ClipGroupEdit { offsetTicks: number }

/** Capture every member; an obsolete or unsafe identity never becomes a subset. */
export function clipGroupCapture(project: AIMuseProject, ids: readonly string[]): ClipGroupCapture | undefined {
  if (ids.length < 2 || ids.length > MAX_CLIP_GROUP_EDIT_COUNT || new Set(ids).size !== ids.length
    || !Number.isSafeInteger(project.revision) || project.revision < 0 || !Number.isSafeInteger(project.revision + 1)) return undefined;
  const selection = clipMembersSelection(project, ids);
  if (selection.clipIds.length !== ids.length || selection.startTick === undefined || selection.endTick === undefined) return undefined;
  const members = ids.map(id => ({ clipId: id, trackId: project.clips[id].trackId, revision: project.clips[id].revision }));
  if (members.some(member => !Number.isSafeInteger(member.revision) || member.revision < 0)) return undefined;
  return { members, request: { projectId: project.id, entityIds: [...ids], range: { ...(selection.trackIds.length === 1 ? { trackId: selection.trackIds[0] } : {}), startTick: selection.startTick, endTick: selection.endTick } } };
}

function movementFromCapture(project: AIMuseProject, capture: ClipGroupCapture, startTick: number): ClipMovementSubject | undefined {
  if (capture.members.some(member => !Number.isSafeInteger(member.revision + 1))) return undefined;
  if (!Number.isSafeInteger(startTick) || startTick < 0) return undefined;
  const offsetTicks = startTick - capture.request.range.startTick; if (!offsetTicks) return undefined;
  const operations: ProjectOperation[] = []; let endTick = -Infinity;
  for (const member of capture.members) {
    const clip = project.clips[member.clipId]; const nextStart = clip.startTick + offsetTicks; const nextEnd = nextStart + clip.durationTicks;
    if (!Number.isSafeInteger(nextStart) || nextStart < 0 || !Number.isSafeInteger(nextEnd)) return undefined;
    // A start-only update preserves stored clip order, including simultaneous voices.
    operations.push({ kind: 'clip.update', clipId: member.clipId, changes: { startTick: nextStart }, expectedRevision: member.revision }); endTick = Math.max(endTick, nextEnd);
  }
  return { ...capture, offsetTicks, operations, request: { ...capture.request, range: { ...capture.request.range, startTick: Math.min(capture.request.range.startTick, startTick), endTick: Math.max(capture.request.range.endTick, endTick) } } };
}

export function clipMovementSubject(project: AIMuseProject, ids: readonly string[], startTick: number): ClipMovementSubject | undefined {
  const capture = clipGroupCapture(project, ids); return capture && movementFromCapture(project, capture, startTick);
}

export function clipStepSubject(project: AIMuseProject, ids: readonly string[], direction: -1 | 1, stepTicks: number): ClipMovementSubject | undefined {
  if ((direction !== -1 && direction !== 1) || !Number.isSafeInteger(stepTicks) || stepTicks < 1) return undefined;
  const capture = clipGroupCapture(project, ids); if (!capture) return undefined; const start = capture.request.range.startTick;
  const next = direction === -1 ? Math.max(0, (Math.ceil(start / stepTicks) - 1) * stepTicks) : (Math.floor(start / stepTicks) + 1) * stepTicks;
  return movementFromCapture(project, capture, next);
}

export function clipTrimSubject(project: AIMuseProject, ids: readonly string[], endTick: number): ClipTrimSubject | undefined {
  if (!Number.isSafeInteger(endTick) || endTick < 1) return undefined;
  const capture = clipGroupCapture(project, ids); if (!capture || capture.members.some(member => !Number.isSafeInteger(member.revision + 1))) return undefined;
  const offsetTicks = endTick - capture.request.range.endTick; if (!offsetTicks) return undefined;
  const operations: ProjectOperation[] = [];
  for (const member of capture.members) {
    const clip = project.clips[member.clipId]; const durationTicks = clip.durationTicks + offsetTicks;
    if (!Number.isSafeInteger(durationTicks) || durationTicks < 1 || !Number.isSafeInteger(clip.startTick + durationTicks)) return undefined;
    operations.push({ kind: 'clip.trim', clipId: member.clipId, startTick: clip.startTick, durationTicks, expectedRevision: member.revision });
  }
  return { ...capture, offsetTicks, operations, request: { ...capture.request, range: { ...capture.request.range, endTick: Math.max(capture.request.range.endTick, endTick) } } };
}

export function clipTrimStepSubject(project: AIMuseProject, ids: readonly string[], direction: -1 | 1, stepTicks: number): ClipTrimSubject | undefined {
  if ((direction !== -1 && direction !== 1) || !Number.isSafeInteger(stepTicks) || stepTicks < 1) return undefined;
  const capture = clipGroupCapture(project, ids); if (!capture) return undefined; const end = capture.request.range.endTick;
  const next = direction === -1 ? (Math.ceil(end / stepTicks) - 1) * stepTicks : (Math.floor(end / stepTicks) + 1) * stepTicks;
  return clipTrimSubject(project, ids, next);
}
