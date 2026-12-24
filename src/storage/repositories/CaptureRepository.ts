import { captureRecordSchema, type CaptureRecord } from '@/domain/assets';
import type { CaptureMode } from '@/domain/capture';
import { PSNAP_ERROR_CODES, PSnapError } from '@/shared/errors';
import { assertValid } from '@/shared/validation';
import {
  fromFavoriteFlag,
  getDatabase,
  toFavoriteFlag,
  type CaptureRow,
  type PSnapDatabase,
} from '@/storage/database';

export interface CaptureQuery {
  domain?: string;
  mode?: CaptureMode;
  favorite?: boolean;
  tag?: string;
  search?: string;
  fromCreatedAt?: number;
  toCreatedAt?: number;
  sortBy?: 'createdAt' | 'updatedAt' | 'title';
  sortDir?: 'asc' | 'desc';
  offset?: number;
  limit?: number;
}

function toRow(record: CaptureRecord): CaptureRow {
  return {
    ...record,
    favorite: toFavoriteFlag(record.favorite),
    tags: [...record.tags],
    assetIds: [...record.assetIds],
    warnings: [...record.warnings],
  };
}

function fromRow(row: CaptureRow): CaptureRecord {
  return {
    ...row,
    favorite: fromFavoriteFlag(row.favorite),
  };
}

export class CaptureRepository {
  constructor(private readonly db: PSnapDatabase = getDatabase()) {}

  async saveCapture(record: CaptureRecord): Promise<CaptureRecord> {
    const validated = assertValid(captureRecordSchema, record, PSNAP_ERROR_CODES.VALIDATION_FAILED);
    await this.db.captures.put(toRow(validated));
    return validated;
  }

  async getCapture(id: string): Promise<CaptureRecord | undefined> {
    const row = await this.db.captures.get(id);
    return row ? fromRow(row) : undefined;
  }

  async listAll(): Promise<CaptureRecord[]> {
    const rows = await this.db.captures.orderBy('createdAt').reverse().toArray();
    return rows.map(fromRow);
  }

  async query(filter: CaptureQuery = {}): Promise<CaptureRecord[]> {
    let rows: CaptureRow[];

    if (filter.favorite !== undefined) {
      rows = await this.db.captures
        .where('favorite')
        .equals(toFavoriteFlag(filter.favorite))
        .toArray();
    } else if (filter.domain) {
      rows = await this.db.captures.where('domain').equals(filter.domain).toArray();
    } else if (filter.mode) {
      rows = await this.db.captures.where('mode').equals(filter.mode).toArray();
    } else {
      rows = await this.db.captures.toArray();
    }

    if (filter.domain) {
      rows = rows.filter((row) => row.domain === filter.domain);
    }
    if (filter.mode) {
      rows = rows.filter((row) => row.mode === filter.mode);
    }
    if (filter.favorite !== undefined) {
      const expected = toFavoriteFlag(filter.favorite);
      rows = rows.filter((row) => row.favorite === expected);
    }
    if (filter.tag) {
      const needle = filter.tag.toLowerCase();
      rows = rows.filter((row) => row.tags.some((tag) => tag.toLowerCase() === needle));
    }
    if (filter.fromCreatedAt !== undefined) {
      rows = rows.filter((row) => row.createdAt >= (filter.fromCreatedAt ?? 0));
    }
    if (filter.toCreatedAt !== undefined) {
      rows = rows.filter((row) => row.createdAt <= (filter.toCreatedAt ?? Number.MAX_SAFE_INTEGER));
    }
    if (filter.search?.trim()) {
      const queryLower = filter.search.trim().toLowerCase();
      rows = rows.filter(
        (row) =>
          row.title.toLowerCase().includes(queryLower) ||
          row.domain.toLowerCase().includes(queryLower) ||
          row.tags.some((tag) => tag.toLowerCase().includes(queryLower)),
      );
    }

    const sortBy = filter.sortBy ?? 'createdAt';
    const dir = filter.sortDir === 'asc' ? 1 : -1;
    rows.sort((a, b) => {
      if (sortBy === 'title') {
        return a.title.localeCompare(b.title) * dir;
      }
      return (a[sortBy] - b[sortBy]) * dir;
    });

    const offset = filter.offset ?? 0;
    const sliced =
      filter.limit !== undefined ? rows.slice(offset, offset + filter.limit) : rows.slice(offset);
    return sliced.map(fromRow);
  }

  async setFavorite(id: string, favorite: boolean): Promise<CaptureRecord> {
    return this.db.transaction('rw', this.db.captures, async () => {
      const existing = await this.db.captures.get(id);
      if (!existing) {
        throw new PSnapError({
          code: PSNAP_ERROR_CODES.NOT_FOUND,
          message: `Capture "${id}" not found.`,
          recoverable: false,
        });
      }
      const updated: CaptureRow = {
        ...existing,
        favorite: toFavoriteFlag(favorite),
        updatedAt: Date.now(),
      };
      await this.db.captures.put(updated);
      return fromRow(updated);
    });
  }

  async updateTags(id: string, tags: readonly string[]): Promise<CaptureRecord> {
    return this.db.transaction('rw', this.db.captures, async () => {
      const existing = await this.db.captures.get(id);
      if (!existing) {
        throw new PSnapError({
          code: PSNAP_ERROR_CODES.NOT_FOUND,
          message: `Capture "${id}" not found.`,
          recoverable: false,
        });
      }
      const normalized = Array.from(new Set(tags.map((tag) => tag.trim()).filter(Boolean)));
      const record = assertValid(
        captureRecordSchema,
        { ...fromRow(existing), tags: normalized, updatedAt: Date.now() },
        PSNAP_ERROR_CODES.VALIDATION_FAILED,
      );
      await this.db.captures.put(toRow(record));
      return record;
    });
  }

  async deleteCapture(id: string): Promise<boolean> {
    const existing = await this.db.captures.get(id);
    if (!existing) return false;
    await this.db.transaction('rw', this.db.captures, this.db.collectionItems, async () => {
      await this.db.collectionItems.where('itemId').equals(id).delete();
      await this.db.captures.delete(id);
    });
    return true;
  }

  async listDomains(): Promise<string[]> {
    const rows = await this.db.captures.toArray();
    return Array.from(new Set(rows.map((row) => row.domain))).sort((a, b) => a.localeCompare(b));
  }
}
