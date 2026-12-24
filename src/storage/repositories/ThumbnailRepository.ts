import { thumbnailRecordSchema, type ThumbnailRecord } from '@/domain/assets';
import { PSNAP_ERROR_CODES, PSnapError } from '@/shared/errors';
import { assertValid } from '@/shared/validation';
import { getDatabase, type PSnapDatabase, type ThumbnailRow } from '@/storage/database';

function stripBlob(row: ThumbnailRow): ThumbnailRecord {
  const { blob: _blob, ...record } = row;
  return record;
}

export class ThumbnailRepository {
  constructor(private readonly db: PSnapDatabase = getDatabase()) {}

  async putThumbnail(record: ThumbnailRecord, blob: Blob): Promise<ThumbnailRecord> {
    if (!blob || typeof blob.size !== 'number') {
      throw new PSnapError({
        code: PSNAP_ERROR_CODES.VALIDATION_FAILED,
        message: 'Thumbnail payload must be a valid Blob.',
        recoverable: false,
      });
    }

    const validated = assertValid(
      thumbnailRecordSchema,
      { ...record, byteSize: blob.size, updatedAt: record.updatedAt || Date.now() },
      PSNAP_ERROR_CODES.VALIDATION_FAILED,
    );

    await this.db.thumbnails.put({ ...validated, blob });
    return validated;
  }

  async getThumbnail(id: string): Promise<ThumbnailRecord | undefined> {
    const row = await this.db.thumbnails.get(id);
    return row ? stripBlob(row) : undefined;
  }

  async getThumbnailWithBlob(id: string): Promise<ThumbnailRow | undefined> {
    return this.db.thumbnails.get(id);
  }

  async getByAssetId(assetId: string): Promise<ThumbnailRow | undefined> {
    return this.db.thumbnails.where('assetId').equals(assetId).first();
  }

  async listByAssetIds(assetIds: readonly string[]): Promise<Map<string, ThumbnailRow>> {
    const result = new Map<string, ThumbnailRow>();
    if (assetIds.length === 0) return result;
    const rows = await this.db.thumbnails
      .where('assetId')
      .anyOf([...assetIds])
      .toArray();
    for (const row of rows) {
      result.set(row.assetId, row);
    }
    return result;
  }

  async getThumbnailsByAssetIds(assetIds: readonly string[]): Promise<Map<string, Blob>> {
    const rows = await this.listByAssetIds(assetIds);
    const blobs = new Map<string, Blob>();
    for (const [assetId, row] of rows) {
      if (row.blob) {
        blobs.set(assetId, row.blob);
      }
    }
    return blobs;
  }

  async deleteThumbnail(id: string): Promise<void> {
    await this.db.thumbnails.delete(id);
  }

  async deleteByAssetId(assetId: string): Promise<number> {
    return this.db.thumbnails.where('assetId').equals(assetId).delete();
  }

  async clearAll(): Promise<number> {
    const count = await this.db.thumbnails.count();
    await this.db.thumbnails.clear();
    return count;
  }

  async getTotalThumbnailBytes(): Promise<number> {
    const rows = await this.db.thumbnails.toArray();
    return rows.reduce((sum, row) => sum + (row.byteSize || row.blob?.size || 0), 0);
  }
}
