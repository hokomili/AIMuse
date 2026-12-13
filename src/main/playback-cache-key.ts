import { createHash } from 'node:crypto';
import type { AIMuseProject } from '@aimuse/core';
import { takeLanePlaybackState } from '../common/take-lane-selection';

export function playbackCacheKey(project: AIMuseProject, version: string): string {
  const subject = createHash('sha256').update(JSON.stringify(takeLanePlaybackState(project))).digest('hex');
  return `${version}:${project.id}:${project.revision}:${subject}`;
}
export function playbackCacheFileName(project: AIMuseProject, version: string): string {
  const identity = createHash('sha256').update(playbackCacheKey(project, version)).digest('hex');
  return `${version}-${project.id.replaceAll(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80)}-${project.revision}-${identity}.wav`;
}
