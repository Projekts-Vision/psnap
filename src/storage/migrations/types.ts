import type { Transaction } from 'dexie';

export interface StorageMigration {
  readonly version: number;
  readonly name: string;
  readonly stores: Readonly<Record<string, string | null>>;
  upgrade?: (tx: Transaction) => Promise<void> | void;
}

export type MigrationStatus = 'fresh' | 'up-to-date' | 'migrated' | 'recovered';

export interface MigrationResult {
  status: MigrationStatus;
  fromVersion: number;
  toVersion: number;
  appliedMigrations: string[];
  seededPresets: number;
  seededBrandKits: number;
  warnings: string[];
}

export interface RecoveryOptions {
  /**
   * When true, deletes and recreates an unreadable/corrupted database.
   * Defaults to false so user data is never silently dropped.
   */
  recoverOnCorruption?: boolean;
  /** Optional custom migrations for testing or forward upgrades. */
  migrations?: readonly StorageMigration[];
  /** Skip seeding built-in presets/starter brand kits. */
  skipSeed?: boolean;
  /** Optional backup callback invoked before destructive recovery reset. */
  onRecovery?: (reason: string) => void;
}
