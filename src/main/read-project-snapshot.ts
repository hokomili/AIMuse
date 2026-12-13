import { createHash } from 'node:crypto';
import { migrateProject, type AIMuseProject, type MediaAsset } from '@aimuse/core';
import { readBoundedFileBytes } from './read-bounded-file-bytes';

/** Verify recorded bytes and canonical schema before admitting the owner's snapshot. */
export async function readProjectSnapshot(path: string, asset: MediaAsset, expectedProjectId: string): Promise<AIMuseProject> {
  const identityMessage = 'Project snapshot no longer matches its recorded asset identity.';
  const bytes = await readBoundedFileBytes(path, undefined, asset.byteLength, 'Project snapshot', identityMessage);
  if (createHash('sha256').update(bytes).digest('hex') !== asset.sha256.toLowerCase()) throw new Error(identityMessage);
  const project = migrateProject(JSON.parse(bytes.toString('utf8')));
  if (project.id !== expectedProjectId) throw new Error('Project snapshot belongs to a different project.');
  return project;
}
