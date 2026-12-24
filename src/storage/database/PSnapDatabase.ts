import Dexie, { type EntityTable, type Table } from 'dexie';
import { PSNAP_ERROR_CODES, PSnapError } from '@/shared/errors';
import {
  PSNAP_DB_STORES,
  REQUIRED_STORE_NAMES,
  type AssetRow,
  type BrandKitRow,
  type CaptureRow,
  type CollectionItemRow,
  type CollectionRow,
  type JobRow,
  type PresetRow,
  type ProjectRow,
  type RecipeRow,
  type ThumbnailRow,
} from './types';

export const PSNAP_DB_NAME = 'psnap-db';
export const PSNAP_DB_VERSION = 1;

export interface SchemaValidationResult {
  valid: boolean;
  missingStores: string[];
  invalidKeyPaths: string[];
  missingIndexes: string[];
}

export class PSnapDatabase extends Dexie {
  assets!: EntityTable<AssetRow, 'id'>;
  thumbnails!: EntityTable<ThumbnailRow, 'id'>;
  captures!: EntityTable<CaptureRow, 'id'>;
  projects!: EntityTable<ProjectRow, 'id'>;
  collections!: EntityTable<CollectionRow, 'id'>;
  collectionItems!: Table<CollectionItemRow, [string, string]>;
  presets!: EntityTable<PresetRow, 'id'>;
  brandKits!: EntityTable<BrandKitRow, 'id'>;
  recipes!: EntityTable<RecipeRow, 'id'>;
  jobs!: EntityTable<JobRow, 'id'>;

  constructor(name: string = PSNAP_DB_NAME) {
    super(name);
    this.version(PSNAP_DB_VERSION).stores({ ...PSNAP_DB_STORES });
  }
}

let singletonDb: PSnapDatabase | null = null;

export function getDatabase(): PSnapDatabase {
  if (!singletonDb) {
    singletonDb = new PSnapDatabase(PSNAP_DB_NAME);
  }
  return singletonDb;
}

export async function closeDatabase(): Promise<void> {
  if (singletonDb) {
    singletonDb.close();
    singletonDb = null;
  }
}

export async function resetDatabaseForTests(): Promise<void> {
  if (singletonDb) {
    const dbName = singletonDb.name;
    singletonDb.close();
    singletonDb = null;
    await Dexie.delete(dbName);
  }
}

/**
 * Validates that every required store, primary key path, and compound index
 * matches the P-Snap v1 IndexedDB schema contract.
 */
export function validateStoreSchema(db: PSnapDatabase): SchemaValidationResult {
  const missingStores: string[] = [];
  const invalidKeyPaths: string[] = [];
  const missingIndexes: string[] = [];

  for (const storeName of REQUIRED_STORE_NAMES) {
    const table = db.tables.find((entry) => entry.name === storeName);
    if (!table) {
      missingStores.push(storeName);
      continue;
    }

    const spec = PSNAP_DB_STORES[storeName];
    const parts = spec.split(',').map((part) => part.trim());
    const expectedPrimary = parts[0] ?? '';

    if (expectedPrimary.startsWith('[') && expectedPrimary.endsWith(']')) {
      const expectedKeys = expectedPrimary.slice(1, -1).split('+');
      const actualPath = table.schema.primKey.keyPath;
      const matchesCompound =
        Array.isArray(actualPath) &&
        actualPath.length === expectedKeys.length &&
        expectedKeys.every((key, idx) => actualPath[idx] === key);
      if (!matchesCompound) {
        invalidKeyPaths.push(`${storeName}:${expectedPrimary}`);
      }
    } else if (table.schema.primKey.keyPath !== expectedPrimary) {
      invalidKeyPaths.push(`${storeName}:${expectedPrimary}`);
    }

    const actualIndexes = new Set(table.schema.indexes.map((index) => index.name));
    for (const expectedIndex of parts.slice(1)) {
      if (!actualIndexes.has(expectedIndex)) {
        missingIndexes.push(`${storeName}.${expectedIndex}`);
      }
    }
  }

  return {
    valid:
      missingStores.length === 0 && invalidKeyPaths.length === 0 && missingIndexes.length === 0,
    missingStores,
    invalidKeyPaths,
    missingIndexes,
  };
}

export function assertValidStoreSchema(db: PSnapDatabase): void {
  const result = validateStoreSchema(db);
  if (!result.valid) {
    throw new PSnapError({
      code: PSNAP_ERROR_CODES.STORAGE_FAILED,
      message: 'IndexedDB schema validation failed.',
      recoverable: false,
      details: {
        missingStores: result.missingStores,
        invalidKeyPaths: result.invalidKeyPaths,
        missingIndexes: result.missingIndexes,
      },
    });
  }
}
