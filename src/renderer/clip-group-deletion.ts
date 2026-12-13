import type { AIMuseProject } from '@aimuse/core';
import { clipGroupCapture, type ClipGroupEdit, type ClipGroupMember } from './clip-group-edits';

export type ClipDeletionMember = ClipGroupMember;
export type ClipDeletionSubject = ClipGroupEdit;

/** Capture the complete selection; never silently delete a surviving subset. */
export function clipDeletionSubject(project: AIMuseProject, ids: readonly string[]): ClipDeletionSubject | undefined {
  const capture = clipGroupCapture(project, ids); return capture && { ...capture, operations: capture.members.map(member => ({ kind: 'clip.delete', clipId: member.clipId, expectedRevision: member.revision })) };
}
