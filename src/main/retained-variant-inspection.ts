import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { AIMuseProjectSchema, type AIMuseProject } from '@aimuse/core';
import { HumanInactiveVariantOriginalSchema } from '../common/human-variants';
import { buildRetainedVariantComparison, RETAINED_VARIANT_INSPECTION_COVERAGE, RetainedVariantInspectionRequestSchema, RetainedVariantInspectionResponseSchema, type RetainedVariantInspectionRequest, type RetainedVariantInspectionResponse } from '../common/retained-variant-inspection';
import { readProjectSnapshot } from './read-project-snapshot';

export type RetainedVariantInspectionHost = {
  getProject(projectId: string): AIMuseProject | undefined;
  resolveAsset(projectId: string, assetId: string): string | undefined;
  queue(projectId: string, work: () => Promise<RetainedVariantInspectionResponse>): Promise<RetainedVariantInspectionResponse>;
};
class InspectionConflict extends Error {}
class InspectionUnavailable extends Error {}
const failure = (code: 'invalid' | 'conflict' | 'unavailable'): RetainedVariantInspectionResponse => ({
  ok: false, code, message: code === 'invalid' ? 'Invalid retained-variant inspection request.' : code === 'conflict' ? 'This project or retained variant changed. Refresh the current observation before inspecting it.' : 'The recorded retained snapshots are unavailable or invalid. Original data was preserved.',
});
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

function observe(host: RetainedVariantInspectionHost, request: RetainedVariantInspectionRequest) {
  const main = host.getProject(request.expectedProject.projectId);
  if (!main || main.id !== request.expectedProject.projectId || main.createdAt !== request.expectedProject.createdAt || main.revision !== request.expectedProject.revision) throw new InspectionConflict();
  const json = JSON.stringify(main);
  if (sha256(json) !== request.expectedMainSha256) throw new InspectionConflict();
  const id = request.expectedVariant.id;
  const original = Object.hasOwn(main.variants, id) ? main.variants[id] : undefined;
  const record = HumanInactiveVariantOriginalSchema.safeParse(original);
  if (!record.success || record.data.id !== id || !isDeepStrictEqual(record.data, request.expectedVariant)) throw new InspectionConflict();
  const checkpointId = record.data.baseCheckpointId;
  const rawCheckpoint = Object.hasOwn(main.checkpoints, checkpointId) ? main.checkpoints[checkpointId] : undefined;
  const checkpoint = AIMuseProjectSchema.shape.checkpoints.valueType.safeParse(rawCheckpoint);
  if (!checkpoint.success || checkpoint.data.id !== checkpointId) throw new InspectionUnavailable();
  const baseAssetId = checkpoint.data.snapshotAssetId;
  const variantAssetId = record.data.snapshotAssetId ?? baseAssetId;
  const baseAsset = AIMuseProjectSchema.shape.assets.valueType.safeParse(Object.hasOwn(main.assets, baseAssetId) ? main.assets[baseAssetId] : undefined);
  const variantAsset = AIMuseProjectSchema.shape.assets.valueType.safeParse(Object.hasOwn(main.assets, variantAssetId) ? main.assets[variantAssetId] : undefined);
  if (!baseAsset.success || !variantAsset.success || baseAsset.data.id !== baseAssetId || variantAsset.data.id !== variantAssetId) throw new InspectionUnavailable();
  const basePath = host.resolveAsset(main.id, baseAssetId), variantPath = host.resolveAsset(main.id, variantAssetId);
  if (!basePath || !variantPath) throw new InspectionUnavailable();
  return { owner: main, main: structuredClone(main), json, capturedAt: new Date().toISOString(), record: record.data, checkpoint: checkpoint.data, baseAsset: baseAsset.data, variantAsset: variantAsset.data, basePath, variantPath, source: record.data.snapshotAssetId === undefined ? 'base-fallback' as const : 'recorded-snapshot' as const };
}
type Observation = ReturnType<typeof observe>;
function assertCurrent(host: RetainedVariantInspectionHost, observed: Observation) {
  const current = host.getProject(observed.main.id);
  if (current !== observed.owner || JSON.stringify(current) !== observed.json || !isDeepStrictEqual(current, observed.main)) throw new InspectionConflict();
  if (host.resolveAsset(observed.main.id, observed.baseAsset.id) !== observed.basePath || host.resolveAsset(observed.main.id, observed.variantAsset.id) !== observed.variantPath) throw new InspectionConflict();
}
function assertOwner(snapshot: AIMuseProject, owner: AIMuseProject) {
  if (snapshot.id !== owner.id || snapshot.createdAt !== owner.createdAt) throw new InspectionUnavailable();
}
const describeSnapshot = (snapshot: AIMuseProject, assetId: string) => ({ assetId, projectId: snapshot.id, name: snapshot.name, createdAt: snapshot.createdAt, updatedAt: snapshot.updatedAt, revision: snapshot.revision });

/** Read only. It never enters the active branch loader, cache or mutation admission. */
export async function inspectRetainedVariant(value: unknown, host: RetainedVariantInspectionHost): Promise<RetainedVariantInspectionResponse> {
  let request: RetainedVariantInspectionRequest;
  try { request = RetainedVariantInspectionRequestSchema.parse(value); } catch { return failure('invalid'); }
  let observed: Observation;
  try { observed = observe(host, request); } catch (cause) { return failure(cause instanceof InspectionConflict ? 'conflict' : 'unavailable'); }
  try {
    return await host.queue(observed.main.id, async () => {
      try {
        assertCurrent(host, observed);
        const base = await readProjectSnapshot(observed.basePath, observed.baseAsset, observed.main.id);
        assertOwner(base, observed.main); assertCurrent(host, observed);
        const variant = await readProjectSnapshot(observed.variantPath, observed.variantAsset, observed.main.id);
        assertOwner(variant, observed.main); assertCurrent(host, observed);
        const comparison = buildRetainedVariantComparison(base, observed.main, variant);
        const response = RetainedVariantInspectionResponseSchema.parse({ ok: true, inspection: {
          kind: 'retained-inactive-variant',
          main: { projectId: observed.main.id, createdAt: observed.main.createdAt, revision: observed.main.revision, name: observed.main.name, updatedAt: observed.main.updatedAt, capturedAt: observed.capturedAt },
          record: observed.record,
          base: { ...describeSnapshot(base, observed.baseAsset.id), checkpointId: observed.checkpoint.id },
          variant: { ...describeSnapshot(variant, observed.variantAsset.id), source: observed.source },
          comparison, coverage: structuredClone(RETAINED_VARIANT_INSPECTION_COVERAGE),
        } });
        assertCurrent(host, observed);
        return response;
      } catch (cause) {
        try { assertCurrent(host, observed); } catch { return failure('conflict'); }
        return failure(cause instanceof InspectionConflict ? 'conflict' : 'unavailable');
      }
    });
  } catch { return failure('unavailable'); }
}
