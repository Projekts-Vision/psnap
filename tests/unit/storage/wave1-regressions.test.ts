// @vitest-environment node
import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createStudioDocument } from '@/domain/documents';
import { PSnapDatabase } from '@/storage/database';
import { openAndRecoverDatabase } from '@/storage/migrations';
import { runGarbageCollection } from '@/storage/maintenance/GarbageCollector';
import { exportWorkspaceArchive, importArchive } from '@/storage/maintenance/PSnapArchive';
import { AssetRepository } from '@/storage/repositories/AssetRepository';
import { BrandKitRepository } from '@/storage/repositories/BrandKitRepository';
import { PresetRepository } from '@/storage/repositories/PresetRepository';
import {
  PreferencesStore,
  createInMemoryStorageArea,
} from '@/storage/repositories/PreferencesStore';
import { ProjectRepository } from '@/storage/repositories/ProjectRepository';
import { ThumbnailRepository } from '@/storage/repositories/ThumbnailRepository';

const PNG_1X1 = new Uint8Array([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0,
  0, 31, 21, 196, 137, 0, 0, 0, 13, 73, 68, 65, 84, 120, 156, 99, 248, 207, 192, 240, 31, 0, 5, 0,
  1, 255, 137, 153, 61, 29, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
]);

let seq = 0;
let db: PSnapDatabase;

describe('Storage Wave 1 deep-audit regressions (#135)', () => {
  beforeEach(async () => {
    db = new PSnapDatabase(`psnap-w1-store-${++seq}-${Date.now()}`);
    await openAndRecoverDatabase(db);
  });

  afterEach(async () => {
    const n = db.name;
    db.close();
    await Dexie.delete(n);
  });

  it('persists unified privacyDetectors inside canonical PreferencesStore', async () => {
    const store = new PreferencesStore(createInMemoryStorageArea());
    const defaults = await store.get();
    expect(defaults.privacyDetectors.email).toBe(true);
    expect(defaults.privacyDetectors.card).toBe(true);

    await store.set({ privacyDetectors: { ...defaults.privacyDetectors, ip: false } });
    const reloaded = await store.get();
    expect(reloaded.privacyDetectors.ip).toBe(false);
    expect(reloaded.privacyDetectors.email).toBe(true);
  });

  it('preserves existing Library tags, favorite, thumbnailId, and brandKitId on Studio saveProject', async () => {
    const repo = new ProjectRepository(db);
    const now = Date.now();
    const doc = createStudioDocument({ name: 'Original', width: 1200, height: 630 });

    await repo.createProject(
      {
        id: 'proj-meta',
        name: 'Original',
        documentId: doc.id,
        thumbnailId: 'thumb-123',
        brandKitId: 'kit-123',
        assetIds: [],
        tags: ['client', 'launch'],
        favorite: true,
        createdAt: now,
        updatedAt: now,
        revision: 1,
      },
      doc,
    );

    const saved = await repo.saveProject(
      {
        id: 'proj-meta',
        name: 'Renamed in Studio',
        documentId: doc.id,
        assetIds: [],
        tags: [],
        favorite: false,
        createdAt: now,
        updatedAt: now + 100,
        revision: 2,
      },
      { ...doc, name: 'Renamed in Studio', revision: 2 },
    );

    expect(saved.project.name).toBe('Renamed in Studio');
    expect(saved.project.tags).toEqual(['client', 'launch']);
    expect(saved.project.favorite).toBe(true);
    expect(saved.project.thumbnailId).toBe('thumb-123');
    expect(saved.project.brandKitId).toBe('kit-123');

    // updateTags works cleanly in transaction
    const tagged = await repo.updateTags('proj-meta', ['updated', 'updated']);
    expect(tagged.tags).toEqual(['updated']);
  });

  it('prunes unreferenced old images ONLY when pruneUnreferencedImages=true', async () => {
    const now = Date.now();
    const old = now - 48 * 60 * 60 * 1000;
    const blob = new Blob([PNG_1X1], { type: 'image/png' });

    await db.assets.bulkPut([
      {
        id: 'img-orphan',
        kind: 'image',
        mimeType: 'image/png',
        width: 1,
        height: 1,
        byteSize: blob.size,
        createdAt: old,
        updatedAt: old,
        blob,
      },
      {
        id: 'img-used',
        kind: 'image',
        mimeType: 'image/png',
        width: 1,
        height: 1,
        byteSize: blob.size,
        createdAt: old,
        updatedAt: old,
        blob,
      },
    ]);
    await db.projects.put({
      id: 'proj-ref',
      name: 'Keep Ref',
      documentId: 'doc-ref',
      assetIds: ['img-used'],
      tags: [],
      favorite: 0,
      createdAt: old,
      updatedAt: old,
      revision: 1,
    });

    const safeRun = await runGarbageCollection(db, { now, pruneUnreferencedImages: false });
    expect(safeRun.deletedTempAssetIds).toEqual([]);
    expect(await db.assets.get('img-orphan')).toBeDefined();

    const pruneRun = await runGarbageCollection(db, { now, pruneUnreferencedImages: true });
    expect(pruneRun.deletedTempAssetIds).toEqual(['img-orphan']);
    expect(await db.assets.get('img-orphan')).toBeUndefined();
    expect(await db.assets.get('img-used')).toBeDefined();
    expect(pruneRun.deletedProjectsCount).toBe(0);
  });

  it('honors overwriteExisting=false during workspace import without clobbering existing rows', async () => {
    const repo = new ProjectRepository(db);
    const now = Date.now();
    const doc = createStudioDocument({ name: 'Original Name', width: 800, height: 600 });
    await repo.createProject(
      {
        id: 'proj-keep-name',
        name: 'Original Name',
        documentId: doc.id,
        assetIds: [],
        tags: [],
        favorite: false,
        createdAt: now,
        updatedAt: now,
        revision: 1,
      },
      doc,
    );

    const backupZip = await exportWorkspaceArchive(db);
    await repo.renameProject('proj-keep-name', 'Updated Local Name');

    const res = await importArchive(db, backupZip, { overwriteExisting: false });
    expect(res.importedCounts.projects).toBe(0);
    expect(res.warnings.length).toBeGreaterThan(0);
    expect((await repo.getProject('proj-keep-name'))?.name).toBe('Updated Local Name');
  });

  it('covers listAssetSizes, seed fast-paths, and thumbnail deleteByAssetId cleanup (#164/#186)', async () => {
    const assets = new AssetRepository(db);
    const thumbs = new ThumbnailRepository(db);
    const presets = new PresetRepository(db);
    const kits = new BrandKitRepository(db);
    const now = Date.now();
    const blob = new Blob([PNG_1X1], { type: 'image/png' });

    await assets.putAsset(
      {
        id: 'sz-1',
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
    const sizes = await assets.listAssetSizes();
    expect(sizes.get('sz-1')).toBe(blob.size);
    expect(await assets.getTotalAssetBytes()).toBe(blob.size);

    // Put two thumbnail rows for the same assetId and verify deleteByAssetId removes both
    await thumbs.putThumbnail(
      {
        id: 'th-old',
        assetId: 'sz-1',
        mimeType: 'image/png',
        width: 1,
        height: 1,
        byteSize: blob.size,
        updatedAt: now,
      },
      blob,
    );
    await thumbs.putThumbnail(
      {
        id: 'th-new',
        assetId: 'sz-1',
        mimeType: 'image/png',
        width: 1,
        height: 1,
        byteSize: blob.size,
        updatedAt: now + 1,
      },
      blob,
    );
    expect(await thumbs.getTotalThumbnailBytes()).toBe(blob.size * 2);
    expect((await thumbs.listByAssetIds(['sz-1'])).has('sz-1')).toBe(true);
    expect(await thumbs.deleteByAssetId('sz-1')).toBe(2);
    expect(await thumbs.clearAll()).toBe(0);

    // openAndRecoverDatabase already seeded built-ins & starters; fast-path returns 0
    expect(await presets.seedBuiltIns()).toBe(0);
    expect(await kits.seedStarters()).toBe(0);
    await db.presets.clear();
    await db.brandKits.clear();
    expect(await presets.seedBuiltIns()).toBeGreaterThan(0);
    expect(await kits.seedStarters()).toBeGreaterThan(0);
  });

  it('defaults to preview destination + autoCopyToClipboard=true and batches getThumbnailsByAssetIds (#218)', async () => {
    const store = new PreferencesStore(createInMemoryStorageArea());
    const defaults = await store.get();
    expect(defaults.preferredCaptureDestination).toBe('preview');
    expect(defaults.autoCopyToClipboard).toBe(true);

    await store.set({ autoCopyToClipboard: false, preferredCaptureDestination: 'studio' });
    const updated = await store.get();
    expect(updated.autoCopyToClipboard).toBe(false);
    expect(updated.preferredCaptureDestination).toBe('studio');

    const thumbs = new ThumbnailRepository(db);
    const blob = new Blob([PNG_1X1], { type: 'image/png' });
    await thumbs.putThumbnail(
      {
        id: 'batch-th-1',
        assetId: 'batch-a-1',
        mimeType: 'image/png',
        width: 1,
        height: 1,
        byteSize: blob.size,
        updatedAt: Date.now(),
      },
      blob,
    );
    const map = await thumbs.getThumbnailsByAssetIds(['batch-a-1', 'missing-a']);
    expect(map.size).toBe(1);
    expect(map.get('batch-a-1')?.size).toBe(blob.size);
    expect((await thumbs.getThumbnailsByAssetIds([])).size).toBe(0);
  });
});
