// @vitest-environment node
import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createStudioDocument } from '@/domain/documents';
import {
  PSnapDatabase,
  REQUIRED_STORE_NAMES,
  fromFavoriteFlag,
  toFavoriteFlag,
  validateStoreSchema,
} from '@/storage/database';
import { openAndRecoverDatabase } from '@/storage/migrations';
import { AssetRepository } from '@/storage/repositories/AssetRepository';
import { JobRepository } from '@/storage/repositories/JobRepository';
import { PreferencesStore, type StorageAreaLike } from '@/storage/repositories/PreferencesStore';
import { runGarbageCollection } from '@/storage/maintenance/GarbageCollector';
import { inspectSharedAsset } from '@/storage/maintenance/SharedAssetGuard';
import {
  formatBudgetLabel,
  getStorageUsage,
  validateBudgetMb,
} from '@/storage/maintenance/StorageBudget';

const PNG_BYTES = new Uint8Array([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0,
  0, 31, 21, 196, 137, 0, 0, 0, 13, 73, 68, 65, 84, 120, 156, 99, 248, 207, 192, 240, 31, 0, 5, 0,
  1, 255, 137, 153, 61, 29, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
]);

let dbCounter = 0;
let db: PSnapDatabase;

function makeMemoryStorageArea(): StorageAreaLike {
  const map = new Map<string, unknown>();
  return {
    async get(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      const out: Record<string, unknown> = {};
      for (const k of list) {
        if (map.has(k)) out[k] = map.get(k);
      }
      return out;
    },
    async set(items) {
      for (const [k, v] of Object.entries(items)) map.set(k, v);
    },
    async remove(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) map.delete(k);
    },
  };
}

describe('Dexie persistence, migrations, GC safety, and budgets', () => {
  beforeEach(() => {
    db = new PSnapDatabase(`psnap-test-${++dbCounter}-${Date.now()}`);
  });

  afterEach(async () => {
    const name = db.name;
    db.close();
    await Dexie.delete(name);
  });

  it('creates all 10 required stores with valid key paths, compound index, and seeds defaults idempotently', async () => {
    const first = await openAndRecoverDatabase(db);
    expect(first.status).toBe('fresh');
    expect(first.seededPresets).toBe(25);
    expect(first.seededBrandKits).toBe(3);

    const validation = validateStoreSchema(db);
    expect(validation.valid).toBe(true);
    expect(REQUIRED_STORE_NAMES).toHaveLength(10);
    expect(db.tables.map((t) => t.name).sort()).toEqual([...REQUIRED_STORE_NAMES].sort());

    // Re-running migration/seed is idempotent
    const second = await openAndRecoverDatabase(db);
    expect(second.status).toBe('up-to-date');
    expect(second.seededPresets).toBe(0);
    expect(second.seededBrandKits).toBe(0);
  });

  it('maps favorite booleans to numeric 0|1 IndexedDB keys for cross-engine queries', async () => {
    await openAndRecoverDatabase(db);
    expect(toFavoriteFlag(true)).toBe(1);
    expect(toFavoriteFlag(false)).toBe(0);
    expect(fromFavoriteFlag(1)).toBe(true);
    expect(fromFavoriteFlag(0)).toBe(false);

    const now = Date.now();
    await db.projects.put({
      id: 'proj-fav',
      name: 'Fav Project',
      documentId: 'doc-fav',
      createdAt: now,
      updatedAt: now,
      favorite: toFavoriteFlag(true),
      assetIds: [],
      tags: [],
      revision: 1,
    });
    await db.projects.put({
      id: 'proj-normal',
      name: 'Normal Project',
      documentId: 'doc-normal',
      createdAt: now,
      updatedAt: now,
      favorite: toFavoriteFlag(false),
      assetIds: [],
      tags: [],
      revision: 1,
    });

    const favs = await db.projects.where('favorite').equals(1).toArray();
    expect(favs.map((p) => p.id)).toEqual(['proj-fav']);
  });

  it('counts asset references across projects/captures/brandKits and blocks unsafe deletion', async () => {
    await openAndRecoverDatabase(db);
    const repo = new AssetRepository(db);
    const now = Date.now();
    const blob = new Blob([PNG_BYTES], { type: 'image/png' });

    await repo.putAsset(
      {
        id: 'asset-shared',
        kind: 'image',
        mimeType: 'image/png',
        byteSize: blob.size,
        width: 1,
        height: 1,
        createdAt: now,
        updatedAt: now,
        sanitized: false,
      },
      blob,
    );

    const doc = createStudioDocument({
      name: 'Doc A',
      width: 100,
      height: 100,
      layers: [
        {
          id: 'img-1',
          type: 'image',
          name: 'Cap',
          visible: true,
          locked: false,
          opacity: 1,
          transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0, scaleX: 1, scaleY: 1 },
          assetId: 'asset-shared',
          fit: 'contain',
        },
      ],
    });
    await db.projects.put({
      id: 'proj-1',
      name: 'Project 1',
      documentId: doc.id,
      createdAt: now,
      updatedAt: now,
      favorite: 0,
      assetIds: ['asset-shared'],
      tags: [],
      revision: 1,
      document: doc,
    });
    await db.captures.put({
      id: 'cap-1',
      title: 'Capture 1',
      domain: 'example.com',
      mode: 'viewport',
      primaryAssetId: 'asset-shared',
      assetIds: ['asset-shared'],
      cssDimensions: { width: 1, height: 1 },
      pixelDimensions: { width: 1, height: 1 },
      devicePixelRatio: 1,
      strategy: 'viewport',
      tags: [],
      favorite: 0,
      warnings: [],
      createdAt: now,
      updatedAt: now,
    });

    const refs = await repo.getAssetReferences('asset-shared');
    expect(refs.totalReferences).toBe(2);
    const impact = await inspectSharedAsset(db, 'asset-shared');
    expect(impact.isShared).toBe(true);
    expect(impact.safeToDelete).toBe(false);
    expect(impact.warningMessage).toContain('1 project');
    expect(impact.warningMessage).toContain('1 capture');

    await expect(repo.deleteAsset('asset-shared')).rejects.toThrow(/still referenced/i);
    expect(await repo.hasAsset('asset-shared')).toBe(true);
  });

  it('recovers interrupted active jobs on startup using canonical transition rules', async () => {
    await openAndRecoverDatabase(db);
    const jobRepo = new JobRepository(db);
    const now = Date.now();

    await jobRepo.saveJob({
      id: 'job-active',
      request: {
        id: 'job-active',
        tabId: 1,
        mode: 'full-page',
        destination: 'studio',
      },
      status: 'capturing',
      phase: 'capturing',
      percent: 40,
      warnings: [],
      createdAt: now - 10_000,
      updatedAt: now - 5_000,
    });
    await jobRepo.saveJob({
      id: 'job-done',
      request: {
        id: 'job-done',
        tabId: 1,
        mode: 'viewport',
        destination: 'studio',
      },
      status: 'completed',
      phase: 'completed',
      percent: 100,
      warnings: [],
      createdAt: now - 10_000,
      updatedAt: now - 5_000,
      completedAt: now - 5_000,
    });

    const candidates = await jobRepo.listInterruptedCandidates();
    expect(candidates.map((j) => j.id)).toEqual(['job-active']);

    const recovered = await jobRepo.markInterruptedJobs(now);
    expect(recovered).toHaveLength(1);
    expect(recovered[0]?.status).toBe('interrupted');
    expect((await jobRepo.getJob('job-done'))?.status).toBe('completed');
  });

  it('computes storage budget thresholds accurately and GC NEVER silently deletes projects or captures', async () => {
    await openAndRecoverDatabase(db);
    const now = Date.now();
    const oldTime = now - 14 * 24 * 60 * 60 * 1000;
    const blob = new Blob([PNG_BYTES], { type: 'image/png' });

    await db.assets.put({
      id: 'src-asset',
      kind: 'image',
      mimeType: 'image/png',
      byteSize: blob.size,
      width: 1,
      height: 1,
      createdAt: oldTime,
      updatedAt: oldTime,
      sanitized: false,
      blob,
    });
    await db.assets.put({
      id: 'temp-orphan',
      kind: 'export',
      mimeType: 'image/png',
      byteSize: blob.size,
      width: 1,
      height: 1,
      createdAt: oldTime,
      updatedAt: oldTime,
      sanitized: false,
      blob,
    });
    await db.thumbnails.put({
      id: 'thumb-orphan',
      assetId: 'missing-asset',
      mimeType: 'image/png',
      byteSize: blob.size,
      width: 1,
      height: 1,
      updatedAt: oldTime,
      blob,
    });
    await db.projects.put({
      id: 'proj-keep',
      name: 'User Project',
      documentId: 'doc-keep',
      createdAt: oldTime,
      updatedAt: oldTime,
      favorite: 0,
      assetIds: ['src-asset'],
      tags: [],
      revision: 1,
    });
    await db.jobs.put({
      id: 'job-old',
      request: {
        id: 'job-old',
        tabId: 1,
        mode: 'viewport',
        destination: 'studio',
      },
      status: 'completed',
      phase: 'completed',
      percent: 100,
      warnings: [],
      createdAt: oldTime,
      updatedAt: oldTime,
      completedAt: oldTime,
    });

    const gc = await runGarbageCollection(db, {
      now,
      cleanOrphanTempAssets: true,
      pruneRegenerableThumbnails: false,
    });
    expect(gc.deletedProjectsCount).toBe(0);
    expect(gc.deletedCapturesCount).toBe(0);
    expect(gc.deletedJobIds).toEqual(['job-old']);
    expect(gc.deletedThumbnailIds).toEqual(['thumb-orphan']);
    expect(gc.deletedTempAssetIds).toEqual(['temp-orphan']);
    expect(await db.projects.get('proj-keep')).toBeDefined();
    expect(await db.assets.get('src-asset')).toBeDefined();

    const usage = await getStorageUsage(db, 250, {
      estimator: { estimate: async () => ({ usage: 1024, quota: 1024 * 1024 }) },
    });
    expect(usage.budgetMb).toBe(250);
    expect(usage.warningLevel).toBe('ok');
    expect(formatBudgetLabel(1024)).toBe('1 GB');
    expect(() => validateBudgetMb(10)).toThrow();
  });

  it('rejects storing oversized base64 screenshots or data URIs in PreferencesStore', async () => {
    const store = new PreferencesStore(makeMemoryStorageArea());
    const saved = await store.set({ theme: 'light', storageBudgetMb: 1024 });
    expect(saved.theme).toBe('light');

    await expect(
      store.set({ defaultFilenamePattern: `data:image/png;base64,${'A'.repeat(256)}` }),
    ).rejects.toThrow(/data URI/i);

    await expect(store.set({ defaultFilenamePattern: 'B'.repeat(2048) })).rejects.toThrow(
      /base64|maximum string/i,
    );
  });
});
