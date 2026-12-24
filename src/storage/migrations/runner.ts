import Dexie from 'dexie';
import { STARTER_BRAND_KITS } from '@/domain/brand-kits';
import { BUILT_IN_PRESETS } from '@/domain/presets';
import { PSNAP_ERROR_CODES, PSnapError, toPSnapError } from '@/shared/errors';
import { defaultLogger } from '@/shared/utilities';
import {
  assertValidStoreSchema,
  toFavoriteFlag,
  type PSnapDatabase,
  type PresetRow,
} from '@/storage/database';
import { SCHEMA_MIGRATIONS, validateMigrationRegistry } from './registry';
import type { MigrationResult, RecoveryOptions, StorageMigration } from './types';

function toPresetRow(preset: (typeof BUILT_IN_PRESETS)[number]): PresetRow {
  return {
    ...preset,
    favorite: toFavoriteFlag(preset.favorite),
    tags: [...preset.tags],
  };
}

/**
 * Registers every migration version onto a Dexie instance before open().
 */
export function registerMigrationsOnDatabase(
  db: PSnapDatabase,
  migrations: readonly StorageMigration[] = SCHEMA_MIGRATIONS,
): void {
  validateMigrationRegistry(migrations);
  for (const migration of migrations) {
    const version = db.version(migration.version).stores({ ...migration.stores });
    if (migration.upgrade) {
      version.upgrade(migration.upgrade);
    }
  }
}

async function readExistingDbVersion(name: string): Promise<number> {
  try {
    const exists = await Dexie.exists(name);
    if (!exists) return 0;
    const probe = new Dexie(name);
    await probe.open();
    const version = probe.verno;
    probe.close();
    return Number.isFinite(version) ? Math.floor(version) : 0;
  } catch {
    return -1;
  }
}

async function seedDefaults(
  db: PSnapDatabase,
): Promise<{ seededPresets: number; seededBrandKits: number }> {
  let seededPresets = 0;
  let seededBrandKits = 0;

  await db.transaction('rw', db.presets, db.brandKits, async () => {
    const existingPresetIds = new Set(await db.presets.toCollection().primaryKeys());
    const missingPresets = BUILT_IN_PRESETS.filter((preset) => !existingPresetIds.has(preset.id));
    if (missingPresets.length > 0) {
      await db.presets.bulkPut(missingPresets.map(toPresetRow));
      seededPresets = missingPresets.length;
    }

    const existingKitIds = new Set(await db.brandKits.toCollection().primaryKeys());
    const missingKits = STARTER_BRAND_KITS.filter((kit) => !existingKitIds.has(kit.id));
    if (missingKits.length > 0) {
      await db.brandKits.bulkPut(
        missingKits.map((kit) => ({
          ...kit,
          gradients: kit.gradients.map((g) => ({ ...g, stops: g.stops.map((s) => ({ ...s })) })),
          logos: kit.logos.map((l) => ({ ...l })),
          backgrounds: kit.backgrounds.map((b) => ({ ...b })),
          canvasPresetIds: [...kit.canvasPresetIds],
        })),
      );
      seededBrandKits = missingKits.length;
    }
  });

  return { seededPresets, seededBrandKits };
}

function isRecoverableCorruptionError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const recoverableNames = new Set([
    'DatabaseClosedError',
    'VersionError',
    'SchemaError',
    'InvalidStateError',
    'DataError',
    'UnknownError',
    'OpenFailedError',
  ]);
  return (
    recoverableNames.has(error.name) ||
    /schema|corrupt|version|object store|not found/i.test(error.message)
  );
}

/**
 * Opens the database, validates schema integrity, applies registered migrations,
 * seeds built-in presets/brand kits idempotently, and handles corrupted DB states safely.
 */
export async function openAndRecoverDatabase(
  db: PSnapDatabase,
  options: RecoveryOptions = {},
): Promise<MigrationResult> {
  const migrations = options.migrations ?? SCHEMA_MIGRATIONS;
  validateMigrationRegistry(migrations);

  const targetVersion = migrations[migrations.length - 1]?.version ?? 1;
  const warnings: string[] = [];
  const appliedMigrations: string[] = [];
  const priorVersion = await readExistingDbVersion(db.name);

  if (priorVersion > targetVersion) {
    throw new PSnapError({
      code: PSNAP_ERROR_CODES.STORAGE_FAILED,
      message: `Database version ${priorVersion} is newer than supported schema version ${targetVersion}.`,
      recoverable: false,
      details: { priorVersion, targetVersion },
    });
  }

  try {
    if (!db.isOpen()) {
      await db.open();
    }
    assertValidStoreSchema(db);
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'Unknown IndexedDB open failure.';
    if (!options.recoverOnCorruption || !isRecoverableCorruptionError(error)) {
      throw toPSnapError(error, PSNAP_ERROR_CODES.STORAGE_FAILED, false);
    }

    defaultLogger.warn('Recovering corrupted IndexedDB database', { dbName: db.name, reason });
    options.onRecovery?.(reason);
    warnings.push(`Recovered database after error: ${reason}`);

    db.close();
    await Dexie.delete(db.name);
    await db.open();
    assertValidStoreSchema(db);

    const seeded = options.skipSeed
      ? { seededPresets: 0, seededBrandKits: 0 }
      : await seedDefaults(db);

    return {
      status: 'recovered',
      fromVersion: Math.max(0, priorVersion),
      toVersion: targetVersion,
      appliedMigrations: migrations.map((m) => m.name),
      seededPresets: seeded.seededPresets,
      seededBrandKits: seeded.seededBrandKits,
      warnings,
    };
  }

  for (const migration of migrations) {
    if (migration.version > Math.max(0, priorVersion)) {
      appliedMigrations.push(migration.name);
    }
  }

  const seeded = options.skipSeed
    ? { seededPresets: 0, seededBrandKits: 0 }
    : await seedDefaults(db);

  const status =
    priorVersion === 0 ? 'fresh' : appliedMigrations.length > 0 ? 'migrated' : 'up-to-date';

  return {
    status,
    fromVersion: Math.max(0, priorVersion),
    toVersion: targetVersion,
    appliedMigrations,
    seededPresets: seeded.seededPresets,
    seededBrandKits: seeded.seededBrandKits,
    warnings,
  };
}
