import { assetRecordSchema, type AssetKind, type AssetRecord } from '@/domain/assets';
import { collectAssetIds } from '@/domain/documents';
import { PSNAP_ERROR_CODES, PSnapError } from '@/shared/errors';
import { assertValid } from '@/shared/validation';
import { getDatabase, type AssetRow, type PSnapDatabase } from '@/storage/database';

export interface AssetReferenceReport {
  assetId: string;
  projectIds: string[];
  captureIds: string[];
  brandKitIds: string[];
  totalReferences: number;
}

export interface AssetListFilter {
  kind?: AssetKind;
  mimeType?: string;
  sanitized?: boolean;
  limit?: number;
  offset?: number;
}

function stripBlob(row: AssetRow): AssetRecord {
  const { blob: _blob, ...record } = row;
  return record;
}

export class AssetRepository {
  constructor(private readonly db: PSnapDatabase = getDatabase()) {}

  async putAsset(record: AssetRecord, blob: Blob): Promise<AssetRecord> {
    if (!blob || typeof blob.size !== 'number') {
      throw new PSnapError({
        code: PSNAP_ERROR_CODES.VALIDATION_FAILED,
        message: 'Asset binary payload must be a valid Blob.',
        recoverable: false,
      });
    }

    const normalized: AssetRecord = {
      ...record,
      byteSize: blob.size,
      updatedAt: record.updatedAt || Date.now(),
    };
    const validated = assertValid(
      assetRecordSchema,
      normalized,
      PSNAP_ERROR_CODES.VALIDATION_FAILED,
    );

    if (blob.type && blob.type !== validated.mimeType) {
      // Preserve explicit validated mimeType when callers construct blobs without type
      // or reject blatant mismatches when both are set and differ.
      const normalizedBlobType = blob.type.toLowerCase();
      const normalizedRecordType = validated.mimeType.toLowerCase();
      if (
        normalizedBlobType !== 'application/octet-stream' &&
        normalizedBlobType !== normalizedRecordType
      ) {
        throw new PSnapError({
          code: PSNAP_ERROR_CODES.VALIDATION_FAILED,
          message: `Asset MIME mismatch: record declares "${validated.mimeType}" but Blob has "${blob.type}".`,
          recoverable: false,
        });
      }
    }

    await this.db.assets.put({
      ...validated,
      blob,
    });
    return validated;
  }

  async getAsset(id: string): Promise<AssetRecord | undefined> {
    const row = await this.db.assets.get(id);
    return row ? stripBlob(row) : undefined;
  }

  async getAssetWithBlob(id: string): Promise<AssetRow | undefined> {
    return this.db.assets.get(id);
  }

  async getAssetBlob(id: string): Promise<Blob | undefined> {
    const row = await this.db.assets.get(id);
    return row?.blob;
  }

  async hasAsset(id: string): Promise<boolean> {
    const count = await this.db.assets.where('id').equals(id).count();
    return count > 0;
  }

  async listAssets(filter: AssetListFilter = {}): Promise<AssetRecord[]> {
    let rows = await this.db.assets.orderBy('createdAt').reverse().toArray();
    if (filter.kind) {
      rows = rows.filter((row) => row.kind === filter.kind);
    }
    if (filter.mimeType) {
      rows = rows.filter((row) => row.mimeType === filter.mimeType);
    }
    if (filter.sanitized !== undefined) {
      rows = rows.filter((row) => Boolean(row.sanitized) === filter.sanitized);
    }
    const offset = filter.offset ?? 0;
    const sliced =
      filter.limit !== undefined ? rows.slice(offset, offset + filter.limit) : rows.slice(offset);
    return sliced.map(stripBlob);
  }

  async getAssetReferences(assetId: string): Promise<AssetReferenceReport> {
    const [projects, captures, brandKits] = await Promise.all([
      this.db.projects.toArray(),
      this.db.captures.toArray(),
      this.db.brandKits.toArray(),
    ]);

    const projectIds: string[] = [];
    for (const project of projects) {
      const docRefs = project.document ? collectAssetIds(project.document) : [];
      if (project.assetIds.includes(assetId) || docRefs.includes(assetId)) {
        projectIds.push(project.id);
      }
    }

    const captureIds: string[] = [];
    for (const capture of captures) {
      if (capture.primaryAssetId === assetId || capture.assetIds.includes(assetId)) {
        captureIds.push(capture.id);
      }
    }

    const brandKitIds: string[] = [];
    for (const kit of brandKits) {
      if (kit.logos.some((logo) => logo.assetId === assetId)) {
        brandKitIds.push(kit.id);
      }
    }

    return {
      assetId,
      projectIds,
      captureIds,
      brandKitIds,
      totalReferences: projectIds.length + captureIds.length + brandKitIds.length,
    };
  }

  async countReferences(assetId: string): Promise<number> {
    const report = await this.getAssetReferences(assetId);
    return report.totalReferences;
  }

  async deleteAsset(id: string, options: { force?: boolean } = {}): Promise<boolean> {
    return this.db.transaction(
      'rw',
      [this.db.assets, this.db.thumbnails, this.db.projects, this.db.captures, this.db.brandKits],
      async () => {
        const existing = await this.db.assets.get(id);
        if (!existing) return false;

        if (!options.force) {
          const refs = await this.getAssetReferences(id);
          if (refs.totalReferences > 0) {
            throw new PSnapError({
              code: PSNAP_ERROR_CODES.STORAGE_FAILED,
              message: `Cannot delete asset "${id}" because it is still referenced by ${refs.totalReferences} item(s).`,
              recoverable: true,
              details: {
                projectIds: refs.projectIds,
                captureIds: refs.captureIds,
                brandKitIds: refs.brandKitIds,
              },
            });
          }
        }

        await this.db.thumbnails.where('assetId').equals(id).delete();
        await this.db.assets.delete(id);
        return true;
      },
    );
  }

  async listAssetSizes(): Promise<Map<string, number>> {
    const sizes = new Map<string, number>();
    await this.db.assets.each((row) => {
      sizes.set(row.id, row.byteSize || row.blob?.size || 0);
    });
    return sizes;
  }

  async getTotalAssetBytes(): Promise<number> {
    let total = 0;
    await this.db.assets.each((row) => {
      total += row.byteSize || row.blob?.size || 0;
    });
    return total;
  }
}
