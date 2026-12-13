import type { AIMuseProject } from '@aimuse/core';
import { endTickAfterSeconds } from '../../packages/core/src/time';

export interface AudioExportOptions { range: 'full' | 'selection'; tailSeconds: number; includeCues?: boolean }
export interface ExportSelection { startTick?: number; endTick?: number }

export function hasExportSelection(selection?: ExportSelection): selection is { startTick: number; endTick: number } {
  const start = selection?.startTick; const end = selection?.endTick;
  return typeof start === 'number' && typeof end === 'number' && Number.isSafeInteger(start) && Number.isSafeInteger(end) && start >= 0 && end > start;
}

/** Resolve an explicitly chosen audio range against the displayed tempo map. */
export function audioExportRange(project: AIMuseProject, options: AudioExportOptions, selection?: ExportSelection): { startTick?: number; endTick?: number } {
  if (!Number.isFinite(options.tailSeconds) || options.tailSeconds < 0 || options.tailSeconds > 60) throw new Error('Audio export tail must be between 0 and 60 seconds.');
  if (options.range === 'selection' && !hasExportSelection(selection)) throw new Error('Select a clip or a positive time range before exporting the selection.');
  if (options.range === 'full' && options.tailSeconds === 0) return {};
  const startTick = options.range === 'selection' ? selection!.startTick! : 0;
  const end = options.range === 'selection' ? selection!.endTick! : Object.values(project.sfxDeliverables).reduce((max, value) => Math.max(max, value.endTick), Object.values(project.clips).reduce((max, clip) => Math.max(max, clip.startTick + clip.durationTicks), project.settings.ppq * 4));
  const endTick = options.tailSeconds ? endTickAfterSeconds(project, end, options.tailSeconds) : end;
  if (!Number.isSafeInteger(endTick) || endTick <= startTick) throw new Error('Audio export range is invalid.');
  return { startTick, endTick };
}
