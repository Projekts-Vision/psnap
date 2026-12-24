import {
  BUILT_IN_PRESETS,
  viewportPresetSchema,
  type PresetCategory,
  type ViewportPreset,
} from '@/domain/presets';
import { PSNAP_ERROR_CODES, PSnapError } from '@/shared/errors';
import { assertValid } from '@/shared/validation';
import {
  fromFavoriteFlag,
  getDatabase,
  toFavoriteFlag,
  type PSnapDatabase,
  type PresetRow,
} from '@/storage/database';

export interface PresetQuery {
  category?: PresetCategory;
  favorite?: boolean;
  builtIn?: boolean;
  search?: string;
}

function toRow(preset: ViewportPreset): PresetRow {
  return {
    ...preset,
    favorite: toFavoriteFlag(preset.favorite),
    tags: [...preset.tags],
  };
}

function fromRow(row: PresetRow): ViewportPreset {
  return {
    ...row,
    favorite: fromFavoriteFlag(row.favorite),
  };
}

export class PresetRepository {
  constructor(private readonly db: PSnapDatabase = getDatabase()) {}

  /** Idempotently inserts all 25 built-in presets without overwriting user favorites/usage. */
  async seedBuiltIns(): Promise<number> {
    if ((await this.db.presets.count()) >= BUILT_IN_PRESETS.length) {
      return 0;
    }
    let inserted = 0;
    await this.db.transaction('rw', this.db.presets, async () => {
      const existingIds = new Set(await this.db.presets.toCollection().primaryKeys());
      const missing = BUILT_IN_PRESETS.filter((preset) => !existingIds.has(preset.id));
      if (missing.length > 0) {
        await this.db.presets.bulkPut(missing.map(toRow));
        inserted = missing.length;
      }
    });
    return inserted;
  }

  async getPreset(id: string): Promise<ViewportPreset | undefined> {
    const row = await this.db.presets.get(id);
    return row ? fromRow(row) : undefined;
  }

  async listPresets(filter: PresetQuery = {}): Promise<ViewportPreset[]> {
    let rows: PresetRow[];
    if (filter.favorite !== undefined) {
      rows = await this.db.presets
        .where('favorite')
        .equals(toFavoriteFlag(filter.favorite))
        .toArray();
    } else if (filter.category) {
      rows = await this.db.presets.where('category').equals(filter.category).toArray();
    } else {
      rows = await this.db.presets.toArray();
    }

    if (filter.category) {
      rows = rows.filter((row) => row.category === filter.category);
    }
    if (filter.builtIn !== undefined) {
      rows = rows.filter((row) => row.builtIn === filter.builtIn);
    }
    if (filter.search?.trim()) {
      const needle = filter.search.trim().toLowerCase();
      rows = rows.filter(
        (row) =>
          row.name.toLowerCase().includes(needle) ||
          row.tags.some((tag) => tag.toLowerCase().includes(needle)) ||
          `${row.width}x${row.height}`.includes(needle),
      );
    }

    rows.sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
    return rows.map(fromRow);
  }

  async savePreset(preset: ViewportPreset): Promise<ViewportPreset> {
    const validated = assertValid(
      viewportPresetSchema,
      preset,
      PSNAP_ERROR_CODES.VALIDATION_FAILED,
    );
    await this.db.presets.put(toRow(validated));
    return validated;
  }

  async setFavorite(id: string, favorite: boolean): Promise<ViewportPreset> {
    return this.db.transaction('rw', this.db.presets, async () => {
      const existing = await this.db.presets.get(id);
      if (!existing) {
        throw new PSnapError({
          code: PSNAP_ERROR_CODES.NOT_FOUND,
          message: `Preset "${id}" not found.`,
          recoverable: false,
        });
      }
      const updated: PresetRow = { ...existing, favorite: toFavoriteFlag(favorite) };
      await this.db.presets.put(updated);
      return fromRow(updated);
    });
  }

  async markUsed(id: string, timestamp: number = Date.now()): Promise<ViewportPreset> {
    return this.db.transaction('rw', this.db.presets, async () => {
      const existing = await this.db.presets.get(id);
      if (!existing) {
        throw new PSnapError({
          code: PSNAP_ERROR_CODES.NOT_FOUND,
          message: `Preset "${id}" not found.`,
          recoverable: false,
        });
      }
      const updated: PresetRow = { ...existing, lastUsedAt: timestamp };
      await this.db.presets.put(updated);
      return fromRow(updated);
    });
  }

  async deletePreset(id: string, options: { allowBuiltIn?: boolean } = {}): Promise<boolean> {
    return this.db.transaction('rw', this.db.presets, async () => {
      const existing = await this.db.presets.get(id);
      if (!existing) return false;
      if (existing.builtIn && !options.allowBuiltIn) {
        throw new PSnapError({
          code: PSNAP_ERROR_CODES.STORAGE_FAILED,
          message: `Built-in preset "${existing.name}" cannot be deleted.`,
          recoverable: false,
        });
      }
      await this.db.presets.delete(id);
      return true;
    });
  }
}
