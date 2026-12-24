// @vitest-environment node
import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BUILT_IN_PRESETS } from '@/domain/presets';
import { createStudioDocument } from '@/domain/documents';
import { createDefaultRecipe } from '@/features/recipes/RecipeValidator';
import {
  PSnapDatabase,
  PSNAP_DB_STORES,
  assertValidStoreSchema,
  closeDatabase,
  getDatabase,
  resetDatabaseForTests,
} from '@/storage/database';
import {
  SCHEMA_MIGRATIONS,
  openAndRecoverDatabase,
  registerMigrationsOnDatabase,
  validateMigrationRegistry,
} from '@/storage/migrations';
import { AssetRepository } from '@/storage/repositories/AssetRepository';
import { BrandKitRepository } from '@/storage/repositories/BrandKitRepository';
import { CaptureRepository } from '@/storage/repositories/CaptureRepository';
import { CollectionRepository } from '@/storage/repositories/CollectionRepository';
import { JobRepository } from '@/storage/repositories/JobRepository';
import {
  PreferencesStore,
  createInMemoryStorageArea,
} from '@/storage/repositories/PreferencesStore';
import { PresetRepository } from '@/storage/repositories/PresetRepository';
import { ProjectRepository } from '@/storage/repositories/ProjectRepository';
import { RecipeRepository } from '@/storage/repositories/RecipeRepository';
import { ThumbnailRepository } from '@/storage/repositories/ThumbnailRepository';
import {
  computeWarningLevel,
  estimateBrowserStorage,
  formatBudgetLabel,
  getStorageUsage,
} from '@/storage/maintenance/StorageBudget';
import { runGarbageCollection } from '@/storage/maintenance/GarbageCollector';
import { inspectSharedAsset } from '@/storage/maintenance/SharedAssetGuard';

const PNG_1X1 = new Uint8Array([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0,
  0, 31, 21, 196, 137, 0, 0, 0, 13, 73, 68, 65, 84, 120, 156, 99, 248, 207, 192, 240, 31, 0, 5, 0,
  1, 255, 137, 153, 61, 29, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
]);

let seq = 0;
let db: PSnapDatabase;

describe('Storage edge cases & >=90% persistence/migration coverage', () => {
  beforeEach(async () => {
    db = new PSnapDatabase(`psnap-edge-${++seq}-${Date.now()}`);
    await openAndRecoverDatabase(db);
  });

  afterEach(async () => {
    const n = db.name;
    db.close();
    await Dexie.delete(n);
    await resetDatabaseForTests();
  });

  it('validates all migration registry invariants and singleton DB lifecycle', async () => {
    expect(() => validateMigrationRegistry([])).toThrow(/at least one/i);
    expect(() =>
      validateMigrationRegistry([{ version: 0, name: 'bad', stores: { ...PSNAP_DB_STORES } }]),
    ).toThrow(/invalid migration version/i);
    expect(() =>
      validateMigrationRegistry([
        { version: 1, name: 'v1', stores: { ...PSNAP_DB_STORES } },
        { version: 1, name: 'dup', stores: { ...PSNAP_DB_STORES } },
      ]),
    ).toThrow(/ascending/i);
    expect(() =>
      validateMigrationRegistry([{ version: 2, name: 'v2', stores: { ...PSNAP_DB_STORES } }]),
    ).toThrow(/version 1/i);
    expect(() =>
      validateMigrationRegistry([
        { version: 1, name: 'missing', stores: { ...PSNAP_DB_STORES, jobs: '' } },
      ]),
    ).toThrow(/missing required store/i);
    expect(() =>
      validateMigrationRegistry([
        { version: 1, name: 'bad-compound', stores: { ...PSNAP_DB_STORES, collectionItems: 'id' } },
      ]),
    ).toThrow(/compound key/i);

    const singleton = getDatabase();
    expect(singleton).toBe(getDatabase());
    await closeDatabase();

    // Register migrations on a fresh db instance and verify schema assertion passes
    const fresh = new PSnapDatabase(`psnap-reg-${Date.now()}`);
    registerMigrationsOnDatabase(fresh, SCHEMA_MIGRATIONS);
    await fresh.open();
    expect(() => assertValidStoreSchema(fresh)).not.toThrow();
    const n = fresh.name;
    fresh.close();
    await Dexie.delete(n);

    // Reject opening when an existing database is at a newer version than supported
    const futureName = `psnap-future-${Date.now()}`;
    const futureDb = new Dexie(futureName);
    futureDb.version(5).stores({ assets: 'id' });
    await futureDb.open();
    futureDb.close();
    const probe = new PSnapDatabase(futureName);
    await expect(openAndRecoverDatabase(probe)).rejects.toThrow(/newer than supported/i);
    probe.close();
    await Dexie.delete(futureName);

    // Assert schema failure on a bare Dexie missing required stores
    const badDb = new Dexie(`psnap-bad-${Date.now()}`);
    badDb.version(1).stores({ assets: 'id' });
    await badDb.open();
    expect(() => assertValidStoreSchema(badDb as unknown as PSnapDatabase)).toThrow(/schema/i);
    const badName = badDb.name;
    badDb.close();
    await Dexie.delete(badName);
  });

  it('exercises PresetRepository, BrandKitRepository, and RecipeRepository full CRUD & guards', async () => {
    const presets = new PresetRepository(db);
    const firstBuiltIn = BUILT_IN_PRESETS[0];
    expect(firstBuiltIn).toBeDefined();
    if (firstBuiltIn) {
      expect(await presets.seedBuiltIns()).toBe(0);
      expect((await presets.getPreset(firstBuiltIn.id))?.id).toBe(firstBuiltIn.id);
      const fav = await presets.setFavorite(firstBuiltIn.id, true);
      expect(fav.favorite).toBe(true);
      const used = await presets.markUsed(firstBuiltIn.id, Date.now());
      expect(used.lastUsedAt).toBeDefined();
      expect(
        (await presets.listPresets({ favorite: true, category: firstBuiltIn.category })).length,
      ).toBeGreaterThanOrEqual(1);
      expect(
        (await presets.listPresets({ search: firstBuiltIn.name.slice(0, 4) })).length,
      ).toBeGreaterThanOrEqual(1);

      const custom = {
        ...firstBuiltIn,
        id: 'custom-p1',
        name: 'My Custom 1500x900',
        builtIn: false,
      };
      await presets.savePreset(custom);
      expect(await presets.deletePreset('custom-p1')).toBe(true);
      expect(await presets.deletePreset('nonexistent')).toBe(false);
    }

    const kits = new BrandKitRepository(db);
    expect(await kits.seedStarters()).toBe(0);
    const allKits = await kits.listBrandKits();
    const starter = allKits[0];
    expect(starter).toBeDefined();
    if (starter) {
      expect((await kits.getBrandKit(starter.id))?.id).toBe(starter.id);
      const dup = await kits.duplicateBrandKit(starter.id, 'Client Copy');
      expect(dup.name).toBe('Client Copy');
      expect(dup.builtIn).toBe(false);
      await kits.saveBrandKit({ ...dup, description: 'Updated' });
      await expect(kits.deleteBrandKit(starter.id)).rejects.toThrow();
      expect(await kits.deleteBrandKit(dup.id)).toBe(true);
      expect(await kits.deleteBrandKit('missing-kit')).toBe(false);
    }

    const recipes = new RecipeRepository(db);
    const r1 = createDefaultRecipe({ id: 'r-1', name: 'One' });
    const r2 = createDefaultRecipe({ id: 'r-2', name: 'Two' });
    await recipes.replaceAll([r1, r2]);
    expect((await recipes.listRecipes()).map((r) => r.id).sort()).toEqual(['r-1', 'r-2']);
    expect((await recipes.requireRecipe('r-1')).name).toBe('One');
    await expect(recipes.requireRecipe('missing-r')).rejects.toThrow();
    expect(await recipes.deleteRecipe('r-2')).toBe(true);
    expect(await recipes.deleteRecipe('missing-r')).toBe(false);
  });

  it('exercises Capture, Project, Collection, Asset, Thumbnail, Job, and Preferences full branches', async () => {
    const now = Date.now();
    const blob = new Blob([PNG_1X1], { type: 'image/png' });
    const assets = new AssetRepository(db);
    const thumbs = new ThumbnailRepository(db);
    const captures = new CaptureRepository(db);
    const projects = new ProjectRepository(db);
    const collections = new CollectionRepository(db);
    const jobs = new JobRepository(db);

    await assets.putAsset(
      {
        id: 'a-solo',
        kind: 'image',
        mimeType: 'image/png',
        width: 1,
        height: 1,
        byteSize: blob.size,
        createdAt: now,
        updatedAt: now,
      },
      blob,
    );
    expect((await assets.getAsset('a-solo'))?.id).toBe('a-solo');
    expect((await assets.getAssetWithBlob('a-solo'))?.blob.size).toBe(blob.size);
    expect((await assets.getAssetBlob('a-solo'))?.size).toBe(blob.size);
    expect(
      (
        await assets.listAssets({
          kind: 'image',
          mimeType: 'image/png',
          sanitized: false,
          limit: 10,
        })
      ).length,
    ).toBe(1);
    expect(await assets.countReferences('a-solo')).toBe(0);
    expect(await assets.getTotalAssetBytes()).toBe(blob.size);
    // Reject MIME mismatch
    await expect(
      assets.putAsset(
        {
          id: 'a-bad',
          kind: 'image',
          mimeType: 'image/jpeg',
          width: 1,
          height: 1,
          byteSize: blob.size,
          createdAt: now,
          updatedAt: now,
        },
        blob,
      ),
    ).rejects.toThrow(/MIME mismatch/i);

    await thumbs.putThumbnail(
      {
        id: 'th-1',
        assetId: 'a-solo',
        mimeType: 'image/png',
        width: 1,
        height: 1,
        byteSize: blob.size,
        updatedAt: now,
      },
      blob,
    );
    expect((await thumbs.getThumbnail('th-1'))?.id).toBe('th-1');
    expect((await thumbs.getThumbnailWithBlob('th-1'))?.id).toBe('th-1');
    expect((await thumbs.listByAssetIds(['a-solo'])).size).toBe(1);
    expect(await thumbs.getTotalThumbnailBytes()).toBe(blob.size);
    await thumbs.deleteThumbnail('th-1');
    expect(await thumbs.clearAll()).toBe(0);
    expect(await assets.deleteAsset('a-solo')).toBe(true);
    expect(await assets.deleteAsset('missing-a')).toBe(false);

    await captures.saveCapture({
      id: 'cap-2',
      title: 'Zebra Page',
      domain: 'z.test',
      mode: 'region',
      assetIds: [],
      primaryAssetId: 'none',
      cssDimensions: { width: 100, height: 100 },
      pixelDimensions: { width: 100, height: 100 },
      devicePixelRatio: 1,
      strategy: 'region',
      tags: ['ui'],
      favorite: false,
      warnings: [],
      createdAt: now,
      updatedAt: now,
    });
    expect((await captures.listAll()).length).toBe(1);
    expect((await captures.getCapture('cap-2'))?.title).toBe('Zebra Page');
    expect(
      (
        await captures.query({
          mode: 'region',
          tag: 'ui',
          fromCreatedAt: now - 10,
          toCreatedAt: now + 10,
          sortBy: 'title',
          sortDir: 'asc',
          limit: 5,
        })
      ).length,
    ).toBe(1);
    await captures.setFavorite('cap-2', true);
    expect((await captures.getCapture('cap-2'))?.favorite).toBe(true);
    expect(await captures.deleteCapture('cap-2')).toBe(true);

    const doc = createStudioDocument({ name: 'Doc', width: 400, height: 300 });
    await projects.createProject(
      {
        id: 'proj-c',
        name: 'Created',
        documentId: doc.id,
        assetIds: [],
        tags: ['x'],
        favorite: false,
        createdAt: now,
        updatedAt: now,
        revision: 0,
      },
      doc,
    );
    await expect(
      projects.createProject({
        id: 'proj-c',
        name: 'Dup',
        documentId: doc.id,
        assetIds: [],
        tags: [],
        favorite: false,
        createdAt: now,
        updatedAt: now,
        revision: 0,
      }),
    ).rejects.toThrow(/already exists/i);
    expect((await projects.getProjectWithDocument('proj-c'))?.document?.name).toBe('Doc');
    expect((await projects.getProject('proj-c'))?.name).toBe('Created');
    expect(
      (
        await projects.listProjects({
          tag: 'x',
          search: 'crea',
          sortBy: 'name',
          sortDir: 'asc',
          limit: 5,
        })
      ).length,
    ).toBe(1);
    await projects.deleteProject('proj-c');

    await collections.createCollection({
      id: 'col-x',
      name: 'Col X',
      createdAt: now,
      updatedAt: now,
    });
    await collections.updateCollection('col-x', { description: 'Desc' });
    expect((await collections.getCollection('col-x'))?.description).toBe('Desc');
    expect((await collections.listCollections()).length).toBe(1);
    await collections.addItem({
      collectionId: 'col-x',
      itemId: 'item-1',
      itemType: 'capture',
      order: 0,
      addedAt: now,
    });
    await collections.addItem({
      collectionId: 'col-x',
      itemId: 'item-2',
      itemType: 'project',
      order: 1,
      addedAt: now,
    });
    expect((await collections.listCollectionsForItem('item-1')).map((c) => c.id)).toEqual([
      'col-x',
    ]);
    await collections.reorderItems('col-x', ['item-2', 'item-1']);
    expect((await collections.listItems('col-x')).map((i) => i.itemId)).toEqual([
      'item-2',
      'item-1',
    ]);
    await collections.deleteCollection('col-x');

    await jobs.saveJob({
      id: 'j-old',
      request: { id: 'j-old', tabId: 1, mode: 'viewport', destination: 'studio' },
      status: 'completed',
      phase: 'completed',
      percent: 100,
      warnings: [],
      createdAt: now - 5000,
      updatedAt: now - 5000,
      completedAt: now - 5000,
    });
    expect((await jobs.listJobs('completed')).length).toBe(1);
    expect((await jobs.listJobs()).length).toBe(1);
    expect(await jobs.deleteCompletedBefore(now)).toBe(1);
    expect(await jobs.deleteJob('missing-j')).toBe(false);

    // PreferencesStore listeners, reset, subscribe
    const prefs = new PreferencesStore(createInMemoryStorageArea());
    let seenTheme = '';
    const unsub = prefs.subscribe((p) => {
      seenTheme = p.theme;
    });
    await prefs.set({ theme: 'system' });
    expect(seenTheme).toBe('system');
    unsub();
    expect((await prefs.reset()).theme).toBe('dark');

    // StorageBudget & GC dryRun & SharedAssetGuard empty
    expect(computeWarningLevel(80)).toBe('warning');
    expect(computeWarningLevel(95)).toBe('critical');
    expect(computeWarningLevel(105)).toBe('exceeded');
    expect(formatBudgetLabel(500)).toBe('500 MB');
    expect(
      (
        await estimateBrowserStorage({
          estimate: async () => {
            throw new Error('blocked');
          },
        })
      ).supported,
    ).toBe(false);
    expect((await getStorageUsage(db, 2048)).budgetMb).toBe(2048);
    expect(
      (await runGarbageCollection(db, { dryRun: true, pruneRegenerableThumbnails: true })).dryRun,
    ).toBe(true);
    expect((await inspectSharedAsset(db, 'unreferenced-id')).safeToDelete).toBe(true);
  });
});
