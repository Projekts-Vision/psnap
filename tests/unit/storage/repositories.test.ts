// @vitest-environment node
import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createStudioDocument } from '@/domain/documents';
import { createDefaultRecipe } from '@/features/recipes/RecipeValidator';
import { PSnapDatabase } from '@/storage/database';
import {
  SCHEMA_MIGRATIONS,
  getLatestSchemaVersion,
  openAndRecoverDatabase,
  validateMigrationRegistry,
} from '@/storage/migrations';
import { BrandKitRepository } from '@/storage/repositories/BrandKitRepository';
import { CaptureRepository } from '@/storage/repositories/CaptureRepository';
import { CollectionRepository } from '@/storage/repositories/CollectionRepository';
import { PresetRepository } from '@/storage/repositories/PresetRepository';
import { ProjectRepository } from '@/storage/repositories/ProjectRepository';
import { RecipeRepository } from '@/storage/repositories/RecipeRepository';
import { ThumbnailRepository } from '@/storage/repositories/ThumbnailRepository';
import {
  exportPackArchive,
  exportWorkspaceArchive,
  importArchive,
} from '@/storage/maintenance/PSnapArchive';
import { createEmptyBrandKit } from '@/features/brand-kits/BrandKitApplier';

const PNG_1X1 = new Uint8Array([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0,
  0, 31, 21, 196, 137, 0, 0, 0, 13, 73, 68, 65, 84, 120, 156, 99, 248, 207, 192, 240, 31, 0, 5, 0,
  1, 255, 137, 153, 61, 29, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
]);

let dbSeq = 0;
let db: PSnapDatabase;

describe('Storage repositories, migrations, and pack archives', () => {
  beforeEach(async () => {
    db = new PSnapDatabase(`psnap-repo-${++dbSeq}-${Date.now()}`);
    await openAndRecoverDatabase(db);
  });

  afterEach(async () => {
    const n = db.name;
    db.close();
    await Dexie.delete(n);
  });

  it('validates migration registry and version numbering', () => {
    expect(getLatestSchemaVersion()).toBeGreaterThanOrEqual(1);
    expect(() => validateMigrationRegistry(SCHEMA_MIGRATIONS)).not.toThrow();
  });

  it('handles ProjectRepository CRUD, autosave revision conflicts, and ThumbnailRepository', async () => {
    const projects = new ProjectRepository(db);
    const thumbs = new ThumbnailRepository(db);
    const now = Date.now();
    const doc = createStudioDocument({ name: 'Hero Shot', width: 1200, height: 630 });

    const created = await projects.saveProject(
      {
        id: 'p1',
        name: 'Hero Shot',
        documentId: doc.id,
        assetIds: [],
        tags: ['launch'],
        favorite: false,
        createdAt: now,
        updatedAt: now,
        revision: 1,
      },
      doc,
    );
    expect(created.project.revision).toBe(1);

    const updated = await projects.autosaveDocument('p1', { ...doc, name: 'Hero Shot v2' }, 1);
    expect(updated.project.revision).toBe(2);

    // Stale revision must conflict instead of silently clobbering newer edits
    await expect(projects.autosaveDocument('p1', doc, 1)).rejects.toThrow(/conflict|revision/i);

    const loadedDoc = await projects.getDocument('p1');
    expect(loadedDoc?.name).toBe('Hero Shot v2');

    await projects.setFavorite('p1', true);
    expect((await projects.listProjects({ favorite: true })).map((p) => p.id)).toEqual(['p1']);

    const thumbBlob = new Blob([PNG_1X1], { type: 'image/png' });
    await thumbs.putThumbnail(
      {
        id: 't1',
        assetId: 'a1',
        mimeType: 'image/png',
        width: 1,
        height: 1,
        byteSize: thumbBlob.size,
        updatedAt: now,
      },
      thumbBlob,
    );
    expect((await thumbs.getByAssetId('a1'))?.id).toBe('t1');
    expect(await thumbs.deleteByAssetId('a1')).toBeGreaterThanOrEqual(1);
    expect(await projects.deleteProject('p1')).toBe(true);
  });

  it('handles CaptureRepository queries and CollectionRepository compound keys', async () => {
    const captures = new CaptureRepository(db);
    const collections = new CollectionRepository(db);
    const now = Date.now();

    await captures.saveCapture({
      id: 'c1',
      title: 'Dashboard Overview',
      domain: 'app.example.com',
      mode: 'full-page',
      assetIds: ['a1'],
      primaryAssetId: 'a1',
      cssDimensions: { width: 1440, height: 900 },
      pixelDimensions: { width: 2880, height: 1800 },
      devicePixelRatio: 2,
      strategy: 'full-page',
      tags: ['analytics', 'q4'],
      favorite: true,
      warnings: [],
      createdAt: now,
      updatedAt: now,
    });

    expect((await captures.query({ domain: 'app.example.com' })).map((c) => c.id)).toEqual(['c1']);
    expect((await captures.query({ favorite: true })).map((c) => c.id)).toEqual(['c1']);
    expect((await captures.query({ search: 'dashboard' })).map((c) => c.id)).toEqual(['c1']);

    await collections.createCollection({
      id: 'col1',
      name: 'Launch Assets',
      createdAt: now,
      updatedAt: now,
    });
    await collections.addItem({
      collectionId: 'col1',
      itemId: 'c1',
      itemType: 'capture',
      order: 0,
      addedAt: now,
    });
    expect((await collections.listItems('col1')).map((i) => i.itemId)).toEqual(['c1']);
    expect(await collections.removeItem('col1', 'c1')).toBe(true);
    expect(await collections.deleteCollection('col1')).toBe(true);
  });

  it('protects built-in presets, manages Brand Kits & Recipes, and round-trips workspace/pack archives', async () => {
    const presets = new PresetRepository(db);
    const kits = new BrandKitRepository(db);
    const recipes = new RecipeRepository(db);

    const allPresets = await presets.listPresets();
    expect(allPresets.length).toBeGreaterThanOrEqual(25);
    const builtIn = allPresets.find((p) => p.builtIn);
    expect(builtIn).toBeDefined();
    if (builtIn) {
      await expect(presets.deletePreset(builtIn.id)).rejects.toThrow(/built-in/i);
    }

    const customKit = createEmptyBrandKit({ name: 'Acme Test' });
    await kits.saveBrandKit(customKit);
    expect((await kits.listBrandKits()).some((k) => k.id === customKit.id)).toBe(true);

    const recipe = createDefaultRecipe({ name: 'Pricing Shot' });
    await recipes.saveRecipe(recipe);
    expect((await recipes.getRecipe(recipe.id))?.name).toBe('Pricing Shot');

    // Reject arbitrary JS inside RecipeRepository
    await expect(
      recipes.saveRecipe({ ...recipe, script: 'alert(1)' } as unknown as typeof recipe),
    ).rejects.toThrow();

    // Round-trip preset/brand-kit/recipe packs and full workspace archive
    const presetPack = await exportPackArchive(db, 'preset-pack');
    const kitPack = await exportPackArchive(db, 'brand-kit');
    const recipePack = await exportPackArchive(db, 'recipe-pack');
    const workspace = await exportWorkspaceArchive(db);

    const freshDb = new PSnapDatabase(`psnap-fresh-${Date.now()}`);
    try {
      await openAndRecoverDatabase(freshDb, { skipSeed: true });
      const resP = await importArchive(freshDb, presetPack);
      const resK = await importArchive(freshDb, kitPack);
      const resR = await importArchive(freshDb, recipePack);
      const resW = await importArchive(freshDb, workspace);
      expect(resP.importedCounts.presets).toBeGreaterThanOrEqual(25);
      expect(resK.importedCounts.brandKits).toBeGreaterThanOrEqual(4);
      expect(resR.importedCounts.recipes).toBe(1);
      expect(resW.kind).toBe('workspace');
    } finally {
      const n = freshDb.name;
      freshDb.close();
      await Dexie.delete(n);
    }
  });
});
