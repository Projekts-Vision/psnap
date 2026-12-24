import { PSNAP_ERROR_CODES, PSnapError } from '@/shared/errors';
import { PSNAP_DB_STORES, REQUIRED_STORE_NAMES } from '@/storage/database';
import type { StorageMigration } from './types';

/**
 * Canonical ordered schema migration registry.
 * Add future v2+ migrations here without mutating historical entries.
 */
export const SCHEMA_MIGRATIONS: readonly StorageMigration[] = [
  {
    version: 1,
    name: 'v1-initial-psnap-schema',
    stores: { ...PSNAP_DB_STORES },
    upgrade: async (tx) => {
      // Ensure any legacy boolean favorite values written by pre-v1 prototypes
      // are normalized to valid IndexedDB numeric keys (0 | 1).
      for (const storeName of ['captures', 'projects', 'presets'] as const) {
        if (!tx.storeNames.includes(storeName)) continue;
        await tx
          .table(storeName)
          .toCollection()
          .modify((row: Record<string, unknown>) => {
            if (typeof row.favorite === 'boolean') {
              row.favorite = row.favorite ? 1 : 0;
            }
          });
      }
    },
  },
];

export function validateMigrationRegistry(migrations: readonly StorageMigration[]): void {
  if (migrations.length === 0) {
    throw new PSnapError({
      code: PSNAP_ERROR_CODES.STORAGE_FAILED,
      message: 'Migration registry must contain at least one schema version.',
      recoverable: false,
    });
  }

  let previousVersion = 0;
  for (const migration of migrations) {
    if (!Number.isInteger(migration.version) || migration.version <= 0) {
      throw new PSnapError({
        code: PSNAP_ERROR_CODES.VALIDATION_FAILED,
        message: `Invalid migration version "${migration.version}" in "${migration.name}".`,
        recoverable: false,
      });
    }
    if (migration.version <= previousVersion) {
      throw new PSnapError({
        code: PSNAP_ERROR_CODES.VALIDATION_FAILED,
        message: `Migrations must be strictly ascending: version ${migration.version} follows ${previousVersion}.`,
        recoverable: false,
      });
    }
    previousVersion = migration.version;
  }

  const v1 = migrations[0];
  if (!v1 || v1.version !== 1) {
    throw new PSnapError({
      code: PSNAP_ERROR_CODES.VALIDATION_FAILED,
      message: 'Migration registry must start at version 1.',
      recoverable: false,
    });
  }

  for (const requiredStore of REQUIRED_STORE_NAMES) {
    const spec = v1.stores[requiredStore];
    if (typeof spec !== 'string' || spec.length === 0) {
      throw new PSnapError({
        code: PSNAP_ERROR_CODES.VALIDATION_FAILED,
        message: `Migration v1 is missing required store definition "${requiredStore}".`,
        recoverable: false,
      });
    }
  }

  if (!v1.stores.collectionItems?.startsWith('[collectionId+itemId]')) {
    throw new PSnapError({
      code: PSNAP_ERROR_CODES.VALIDATION_FAILED,
      message: 'Migration v1 collectionItems store must use compound key [collectionId+itemId].',
      recoverable: false,
    });
  }
}

export function getLatestSchemaVersion(
  migrations: readonly StorageMigration[] = SCHEMA_MIGRATIONS,
): number {
  validateMigrationRegistry(migrations);
  return migrations[migrations.length - 1]?.version ?? 1;
}
