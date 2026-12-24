import { TERMINAL_JOB_STATUSES } from '@/domain/capture';
import { getDatabase, type PSnapDatabase } from '@/storage/database';
import { inspectSharedAssets } from './SharedAssetGuard';

export const DEFAULT_JOB_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
export const DEFAULT_ORPHAN_TEMP_ASSET_AGE_MS = 24 * 60 * 60 * 1000; // 24 hours

export interface GarbageCollectionOptions {
  now?: number;
  dryRun?: boolean;
  /** Maximum age for completed/failed/cancelled/interrupted job records. */
  jobMaxAgeMs?: number;
  /** When true, clears all regenerable cached thumbnails (never deletes source assets). */
  pruneRegenerableThumbnails?: boolean;
  /** When true, deletes ONLY unreferenced temporary assets of kind `export` or `thumbnail`. */
  cleanOrphanTempAssets?: boolean;
  /**
   * When true, also removes unreferenced `image` / `sanitized-image` assets older than
   * `orphanMinAgeMs` with ZERO references across projects, documents, captures, and brand kits.
   * Defaults to false for safety.
   */
  pruneUnreferencedImages?: boolean;
  /** Minimum age before an unreferenced temp or orphan image asset can be cleaned. */
  orphanMinAgeMs?: number;
}

export interface GarbageCollectionResult {
  dryRun: boolean;
  deletedJobIds: string[];
  deletedThumbnailIds: string[];
  deletedTempAssetIds: string[];
  reclaimedBytes: number;
  /** Always 0 — GarbageCollector is forbidden from deleting user projects or captures. */
  deletedProjectsCount: 0;
  deletedCapturesCount: 0;
}

const TEMP_ASSET_KINDS = new Set(['export', 'thumbnail']);
const IMAGE_ASSET_KINDS = new Set(['image', 'sanitized-image']);

/**
 * Safe garbage collector for P-Snap local persistence.
 * INVARIANT: Never deletes user projects, captures, collections, presets,
 * brand kits, or recipes. Removes unreferenced image assets only when
 * `pruneUnreferencedImages` is explicitly true and ref count is strictly zero.
 */
export async function runGarbageCollection(
  db: PSnapDatabase = getDatabase(),
  options: GarbageCollectionOptions = {},
): Promise<GarbageCollectionResult> {
  const now = options.now ?? Date.now();
  const dryRun = options.dryRun ?? false;
  const jobMaxAgeMs = options.jobMaxAgeMs ?? DEFAULT_JOB_MAX_AGE_MS;
  const orphanMinAgeMs = options.orphanMinAgeMs ?? DEFAULT_ORPHAN_TEMP_ASSET_AGE_MS;
  const terminalStatuses = new Set(TERMINAL_JOB_STATUSES);

  return db.transaction(
    'rw',
    [db.jobs, db.thumbnails, db.assets, db.projects, db.captures, db.brandKits],
    async () => {
      const [jobs, assets, thumbnails] = await Promise.all([
        db.jobs.toArray(),
        db.assets.toArray(),
        db.thumbnails.toArray(),
      ]);

      const deletedJobIds = jobs
        .filter((job) => {
          if (!terminalStatuses.has(job.status)) return false;
          const finishedAt = job.completedAt ?? job.updatedAt;
          return now - finishedAt >= jobMaxAgeMs;
        })
        .map((job) => job.id);

      const assetIdSet = new Set(assets.map((asset) => asset.id));
      let reclaimedBytes = 0;
      const deletedThumbnailIds: string[] = [];

      for (const thumb of thumbnails) {
        const isOrphan = !assetIdSet.has(thumb.assetId);
        if (isOrphan || options.pruneRegenerableThumbnails) {
          deletedThumbnailIds.push(thumb.id);
          reclaimedBytes += thumb.byteSize || thumb.blob?.size || 0;
        }
      }

      const deletedTempAssetIds: string[] = [];
      const candidateAssets = assets.filter((asset) => {
        if (now - asset.createdAt < orphanMinAgeMs) return false;
        if (options.cleanOrphanTempAssets && TEMP_ASSET_KINDS.has(asset.kind)) return true;
        if (options.pruneUnreferencedImages && IMAGE_ASSET_KINDS.has(asset.kind)) return true;
        return false;
      });

      if (candidateAssets.length > 0) {
        const impacts = await inspectSharedAssets(
          db,
          candidateAssets.map((asset) => asset.id),
        );
        const impactById = new Map(impacts.map((impact) => [impact.assetId, impact]));
        for (const asset of candidateAssets) {
          const impact = impactById.get(asset.id);
          if (impact?.safeToDelete) {
            deletedTempAssetIds.push(asset.id);
            reclaimedBytes += asset.byteSize || asset.blob?.size || 0;
          }
        }
      }

      // Also drop thumbnails belonging to newly deleted orphan assets.
      if (deletedTempAssetIds.length > 0) {
        const deletedAssetSet = new Set(deletedTempAssetIds);
        const alreadyQueued = new Set(deletedThumbnailIds);
        for (const thumb of thumbnails) {
          if (deletedAssetSet.has(thumb.assetId) && !alreadyQueued.has(thumb.id)) {
            deletedThumbnailIds.push(thumb.id);
            reclaimedBytes += thumb.byteSize || thumb.blob?.size || 0;
          }
        }
      }

      if (!dryRun) {
        if (deletedJobIds.length > 0) {
          await db.jobs.bulkDelete(deletedJobIds);
        }
        if (deletedThumbnailIds.length > 0) {
          await db.thumbnails.bulkDelete(deletedThumbnailIds);
        }
        if (deletedTempAssetIds.length > 0) {
          await db.assets.bulkDelete(deletedTempAssetIds);
        }
      }

      return {
        dryRun,
        deletedJobIds,
        deletedThumbnailIds,
        deletedTempAssetIds,
        reclaimedBytes,
        deletedProjectsCount: 0 as const,
        deletedCapturesCount: 0 as const,
      };
    },
  );
}
