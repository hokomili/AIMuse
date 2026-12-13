import { validWavCuePoints, WavCueChangesSchema } from '../../packages/core/src/wav-cue-points';
import type { AIMuseProject, WavCuePoint } from '@aimuse/core';
import { transaction } from './editor-helpers';

export interface SourceCueEditSnapshot {
  projectId: string; assetId: string; revision: number; frames: number; cue: WavCuePoint;
}
export class SourceCueConflictError extends Error {}

export function captureSourceCueEdit(project: AIMuseProject, assetId: string, cueId: number): SourceCueEditSnapshot {
  const asset = project.assets[assetId]; const cue = asset?.sampleCues?.find(point => point.id === cueId);
  if (!asset || !validWavCuePoints(asset) || !cue || !Number.isSafeInteger(asset.durationSamples) || asset.durationSamples! <= 0) throw new Error('Project source cue metadata is unavailable. Choose a current WAV cue.');
  return { projectId: project.id, assetId, revision: asset.revision, frames: asset.durationSamples!, cue: { ...cue } };
}

export function sourceCueValues(label: string, frame: string): { frame: number; label: string | null } {
  const value = Number(frame);
  if (!frame.trim() || !Number.isSafeInteger(value) || value < 0 || value > 0xffff_ffff) throw new Error('Choose a whole source frame from 0 to 4,294,967,295.');
  const changes = WavCueChangesSchema.safeParse({ frame: value, label: label === '' ? null : label });
  if (!changes.success) throw new Error('Cue labels support up to 500 printable Latin-1 characters. Leave the label blank to remove it.');
  return { frame: value, label: label === '' ? null : label };
}

export function sourceCueEdit(project: AIMuseProject, base: SourceCueEditSnapshot, label: string, frame: string) {
  const values = sourceCueValues(label, frame); const asset = project.assets[base.assetId];
  if (project.id !== base.projectId || !asset || asset.revision !== base.revision || asset.durationSamples !== base.frames) throw new SourceCueConflictError('Source asset changed. Retry the cue edit from the current metadata.');
  if (!asset.sampleCues?.some(point => point.id === base.cue.id)) throw new SourceCueConflictError('Project source cue no longer exists. Choose a current cue.');
  if (values.frame >= base.frames) throw new Error(`Choose a source frame from 0 to ${Math.min(base.frames - 1, 0xffff_ffff).toLocaleString('en-US')}.`);
  const changes = { ...(values.frame !== base.cue.frame ? { frame: values.frame } : {}), ...(values.label !== (base.cue.label ?? null) ? { label: values.label } : {}) };
  if (!Object.keys(changes).length) return undefined;
  return transaction(project, 'Edit project source cue', [{ kind: 'asset.cue.update', assetId: base.assetId, cueId: base.cue.id, expectedRevision: base.revision, changes }]);
}
