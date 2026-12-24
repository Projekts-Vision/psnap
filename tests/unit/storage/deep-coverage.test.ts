// @vitest-environment node
import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { zipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PSNAP_ARCHIVE_FORMAT, PSNAP_ARCHIVE_VERSION } from '@/domain/assets';
import { createStudioDocument } from '@/domain/documents';
import { createEmptyBrandKit } from '@/features/brand-kits/BrandKitApplier';
import { createDefaultRecipe } from '@/features/recipes/RecipeValidator';
import { PSnapDatabase } from '@/storage/database';
import { openAndRecoverDatabase } from '@/storage/migrations';
import {
  assertSafeSvgContent,
  detectImageMimeFromMagicBytes,
  isExecutableMagicBytes,
  safeUnzipEntries,
  verifyEntryContentMatchesMime,
} from '@/storage/maintenance/archiveSecurity';
import {
  exportPackArchive,
  exportProjectArchive,
  exportWorkspaceArchive,
  importArchive,
  inspectArchive,
} from '@/storage/maintenance/PSnapArchive';
import { inspectSharedAsset, inspectSharedAssets } from '@/storage/maintenance/SharedAssetGuard';
import {
  PreferencesStore,
  assertLightweightPreferencesPayload,
  createInMemoryStorageArea,
} from '@/storage/repositories/PreferencesStore';
import { BrandKitRepository } from '@/storage/repositories/BrandKitRepository';
import { CaptureRepository } from '@/storage/repositories/CaptureRepository';
import { CollectionRepository } from '@/storage/repositories/CollectionRepository';
import { ProjectRepository } from '@/storage/repositories/ProjectRepository';
import { PresetRepository } from '@/storage/repositories/PresetRepository';
import { RecipeRepository } from '@/storage/repositories/RecipeRepository';

const PNG_1X1 = new Uint8Array([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0,
  0, 31, 21, 196, 137, 0, 0, 0, 13, 73, 68, 65, 84, 120, 156, 99, 248, 207, 192, 240, 31, 0, 5, 0,
  1, 255, 137, 153, 61, 29, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
]);
const WEBP_HDR = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
]);
const enc = new TextEncoder();

let seq = 0;
let db: PSnapDatabase;

describe('Storage deep coverage — archiveSecurity, PSnapArchive, runner, prefs & repos', () => {
  beforeEach(async () => {
    db = new PSnapDatabase(`psnap-deep-${++seq}-${Date.now()}`);
    await openAndRecoverDatabase(db);
  });

  afterEach(async () => {
    const n = db.name;
    db.close();
    await Dexie.delete(n);
  });

  it('covers archiveSecurity binary signatures, SVG safety, WebP detection, and unzip error paths', () => {
    expect(isExecutableMagicBytes(new Uint8Array([0xfe, 0xed, 0xfa, 0xcf]))).toBe(true); // Mach-O
    expect(isExecutableMagicBytes(new Uint8Array([0x50, 0x4b, 0x03, 0x04]))).toBe(true); // nested ZIP
    expect(isExecutableMagicBytes(new Uint8Array([0x00, 0x61, 0x73, 0x6d]))).toBe(true); // WASM
    expect(isExecutableMagicBytes(new Uint8Array([0x01]))).toBe(false);
    expect(detectImageMimeFromMagicBytes(WEBP_HDR)).toBe('image/webp');
    expect(detectImageMimeFromMagicBytes(enc.encode('<svg viewBox="0 0 1 1"></svg>'))).toBe(
      'image/svg+xml',
    );
    expect(detectImageMimeFromMagicBytes(new Uint8Array([1, 2, 3]))).toBeNull();

    // Valid safe SVG passes
    expect(() =>
      assertSafeSvgContent(enc.encode('<svg viewBox="0 0 10 10"><rect/></svg>'), 'assets/ok.svg'),
    ).not.toThrow();
    expect(() => assertSafeSvgContent(enc.encode('not-svg'), 'assets/bad.svg')).toThrow(
      /malformed/i,
    );
    expect(() =>
      verifyEntryContentMatchesMime('assets/x.svg', 'image/svg+xml', enc.encode('<svg></svg>')),
    ).not.toThrow();
    expect(() =>
      verifyEntryContentMatchesMime('assets/x.json', 'application/json', enc.encode('{bad')),
    ).toThrow(/invalid JSON/i);
    expect(() =>
      verifyEntryContentMatchesMime('assets/x.png', 'image/png', new Uint8Array([1, 2, 3, 4])),
    ).toThrow(/magic bytes/i);

    // Non-ZIP / empty / case-collision ZIP
    expect(() => safeUnzipEntries(new Uint8Array(0))).toThrow(/empty/i);
    expect(() => safeUnzipEntries(enc.encode('not-a-zip'))).toThrow(/header/i);
    const dupCase = zipSync({ 'assets/A.png': PNG_1X1, 'assets/a.png': PNG_1X1 }, { level: 0 });
    expect(() => safeUnzipEntries(dupCase)).toThrow(/case-colliding|duplicate/i);
  });

  it('rejects malformed manifests, undeclared entries, size/checksum mismatches, and missing entries', async () => {
    const now = Date.now();
    const docBytes = enc.encode('{}');
    const makeZip = (files: Record<string, Uint8Array>) => zipSync(files, { level: 0 });

    // Missing manifest.json
    await expect(inspectArchive(makeZip({ 'document.json': docBytes }))).rejects.toThrow(
      /missing manifest/i,
    );

    // Undeclared extra file
    const manifestUndeclared = enc.encode(
      JSON.stringify({
        format: PSNAP_ARCHIVE_FORMAT,
        version: PSNAP_ARCHIVE_VERSION,
        kind: 'project',
        createdAt: now,
        appVersion: '1.0.0',
        entries: [{ path: 'document.json', mimeType: 'application/json', byteSize: 2 }],
      }),
    );
    await expect(
      inspectArchive(
        makeZip({
          'manifest.json': manifestUndeclared,
          'document.json': docBytes,
          'assets/sneaky.png': PNG_1X1,
        }),
      ),
    ).rejects.toThrow(/undeclared entry/i);

    // Declared entry missing
    const manifestMissing = enc.encode(
      JSON.stringify({
        format: PSNAP_ARCHIVE_FORMAT,
        version: PSNAP_ARCHIVE_VERSION,
        kind: 'project',
        createdAt: now,
        appVersion: '1.0.0',
        entries: [
          { path: 'document.json', mimeType: 'application/json', byteSize: 2 },
          { path: 'assets/ghost.png', mimeType: 'image/png', byteSize: PNG_1X1.byteLength },
        ],
      }),
    );
    await expect(
      inspectArchive(makeZip({ 'manifest.json': manifestMissing, 'document.json': docBytes })),
    ).rejects.toThrow(/missing declared entry/i);

    // Size mismatch
    const manifestSize = enc.encode(
      JSON.stringify({
        format: PSNAP_ARCHIVE_FORMAT,
        version: PSNAP_ARCHIVE_VERSION,
        kind: 'project',
        createdAt: now,
        appVersion: '1.0.0',
        entries: [{ path: 'document.json', mimeType: 'application/json', byteSize: 999 }],
      }),
    );
    await expect(
      inspectArchive(makeZip({ 'manifest.json': manifestSize, 'document.json': docBytes })),
    ).rejects.toThrow(/size mismatch/i);

    // Checksum mismatch
    const manifestHash = enc.encode(
      JSON.stringify({
        format: PSNAP_ARCHIVE_FORMAT,
        version: PSNAP_ARCHIVE_VERSION,
        kind: 'project',
        createdAt: now,
        appVersion: '1.0.0',
        entries: [
          {
            path: 'document.json',
            mimeType: 'application/json',
            byteSize: 2,
            sha256: '0'.repeat(64),
          },
        ],
      }),
    );
    await expect(
      inspectArchive(makeZip({ 'manifest.json': manifestHash, 'document.json': docBytes })),
    ).rejects.toThrow(/checksum mismatch/i);

    // Nonexistent project export
    await expect(exportProjectArchive(db, 'missing-project')).rejects.toThrow(/not found/i);
  });

  it(
    'round-trips full workspace with captures, collections, items, thumbnails, and brand-kit logo refs',
    { timeout: 15_000 },
    async () => {
      const now = Date.now();
      const blob = new Blob([PNG_1X1], { type: 'image/png' });
      await db.assets.put({
        id: 'ws-a1',
        kind: 'image',
        mimeType: 'image/png',
        width: 1,
        height: 1,
        byteSize: blob.size,
        createdAt: now,
        updatedAt: now,
        sanitized: false,
        blob,
      });
      await db.thumbnails.put({
        id: 'ws-t1',
        assetId: 'ws-a1',
        mimeType: 'image/png',
        width: 1,
        height: 1,
        byteSize: blob.size,
        updatedAt: now,
        blob,
      });
      const doc = createStudioDocument({ name: 'WS Doc', width: 800, height: 600 });
      await new ProjectRepository(db).createProject(
        {
          id: 'ws-p1',
          name: 'WS Project',
          documentId: doc.id,
          thumbnailId: 'ws-t1',
          assetIds: ['ws-a1'],
          tags: ['ws'],
          favorite: true,
          createdAt: now,
          updatedAt: now,
          revision: 1,
        },
        doc,
      );
      await new CaptureRepository(db).saveCapture({
        id: 'ws-c1',
        title: 'WS Capture',
        domain: 'ws.test',
        mode: 'viewport',
        assetIds: ['ws-a1'],
        primaryAssetId: 'ws-a1',
        cssDimensions: { width: 1, height: 1 },
        pixelDimensions: { width: 1, height: 1 },
        devicePixelRatio: 1,
        strategy: 'viewport',
        tags: [],
        favorite: false,
        warnings: [],
        createdAt: now,
        updatedAt: now,
      });
      const cols = new CollectionRepository(db);
      await cols.createCollection({
        id: 'ws-col1',
        name: 'WS Col',
        createdAt: now,
        updatedAt: now,
      });
      await cols.addItem({
        collectionId: 'ws-col1',
        itemId: 'ws-c1',
        itemType: 'capture',
        order: 0,
        addedAt: now,
      });
      const kitWithLogo = createEmptyBrandKit({ name: 'Logo Kit' });
      kitWithLogo.logos = [{ id: 'lg1', label: 'Main', assetId: 'ws-a1', variant: 'mark' }];
      await new BrandKitRepository(db).saveBrandKit(kitWithLogo);
      await new RecipeRepository(db).saveRecipe(createDefaultRecipe({ name: 'WS Recipe' }));

      // SharedAssetGuard sees project + capture + brand kit references
      const impact = await inspectSharedAsset(db, 'ws-a1');
      expect(impact.projects).toHaveLength(1);
      expect(impact.captures).toHaveLength(1);
      expect(impact.brandKits).toHaveLength(1);
      expect(impact.warningMessage).toContain('brand kit');
      expect(await inspectSharedAssets(db, [])).toEqual([]);

      // Project archive includes previews/ thumbnail
      const projZip = await exportProjectArchive(db, 'ws-p1');
      const projInfo = await inspectArchive(projZip);
      expect([...projInfo.entries.keys()].some((k) => k.startsWith('previews/'))).toBe(true);

      // Filtered pack exports
      const presetZip = await exportPackArchive(db, 'preset-pack', undefined);
      const kitZip = await exportPackArchive(db, 'brand-kit', [kitWithLogo.id]);
      const recipeZip = await exportPackArchive(db, 'recipe-pack');
      expect((await inspectArchive(presetZip)).manifest.kind).toBe('preset-pack');
      expect((await inspectArchive(kitZip)).manifest.kind).toBe('brand-kit');
      expect((await inspectArchive(recipeZip)).manifest.kind).toBe('recipe-pack');

      // Full workspace export + import into clean DB
      const wsZip = await exportWorkspaceArchive(db);
      const targetDb = new PSnapDatabase(`psnap-ws-target-${Date.now()}`);
      try {
        await openAndRecoverDatabase(targetDb, { skipSeed: true });
        const res = await importArchive(targetDb, wsZip);
        expect(res.importedCounts.projects).toBe(1);
        expect(res.importedCounts.captures).toBe(1);
        expect(res.importedCounts.collections).toBe(1);
        expect(res.importedCounts.collectionItems).toBe(1);
        expect(res.importedCounts.assets).toBe(1);
        expect(res.importedCounts.recipes).toBe(1);
      } finally {
        const n = targetDb.name;
        targetDb.close();
        await Dexie.delete(n);
      }
    },
  );

  it('covers PreferencesStore depth/type guards, recovery from missing schema, and repository error paths', async () => {
    expect(() =>
      assertLightweightPreferencesPayload({ a: { b: { c: { d: { e: { f: { g: 1 } } } } } } }),
    ).toThrow(/nesting depth/i);
    expect(() => assertLightweightPreferencesPayload({ bad: () => 1 })).toThrow(/unsupported/i);

    const prefs = new PreferencesStore(createInMemoryStorageArea());
    await prefs.set({ defaultExportFormat: 'webp', customPrivacyPatterns: ['ACME-\\d+'] });
    expect((await prefs.get()).defaultExportFormat).toBe('webp');

    // Corrupted stored prefs fall back gracefully to defaults
    const corruptArea = createInMemoryStorageArea();
    await corruptArea.set({ 'psnap.preferences.v1': { theme: 'neon-invalid' } });
    expect((await new PreferencesStore(corruptArea).get()).theme).toBe('dark');

    // Missing chrome.storage throws cleanly
    await expect(new PreferencesStore().get()).rejects.toThrow(/unavailable/i);

    // opt-in recovery when IndexedDB throws a recoverable SchemaError on first open
    const recoveringDb = new PSnapDatabase(`psnap-corrupt-${Date.now()}`);
    const openSpy = vi.spyOn(recoveringDb, 'open').mockImplementationOnce(() => {
      const err = new Error('Object store not found');
      err.name = 'SchemaError';
      return Dexie.Promise.reject(err) as ReturnType<PSnapDatabase['open']>;
    });
    const recovered = await openAndRecoverDatabase(recoveringDb, { recoverOnCorruption: true });
    expect(recovered.status).toBe('recovered');
    openSpy.mockRestore();
    recoveringDb.close();
    await Dexie.delete(recoveringDb.name);

    // Repository not-found / delete error branches
    const presets = new PresetRepository(db);
    await expect(presets.setFavorite('missing', true)).rejects.toThrow();
    await expect(presets.markUsed('missing')).rejects.toThrow();
    const kits = new BrandKitRepository(db);
    await expect(kits.duplicateBrandKit('missing')).rejects.toThrow();
    const cols = new CollectionRepository(db);
    await expect(cols.updateCollection('missing', { name: 'X' })).rejects.toThrow();
    await expect(
      cols.addItem({
        collectionId: 'missing',
        itemId: 'i1',
        itemType: 'capture',
        order: 0,
        addedAt: Date.now(),
      }),
    ).rejects.toThrow();
    expect(await cols.removeItem('missing', 'i1')).toBe(false);
    expect(await cols.deleteCollection('missing')).toBe(false);
    const projects = new ProjectRepository(db);
    await expect(projects.setFavorite('missing', true)).rejects.toThrow();
    await expect(
      projects.autosaveDocument('missing', createStudioDocument({ name: 'X' })),
    ).rejects.toThrow();
    const captures = new CaptureRepository(db);
    await expect(captures.setFavorite('missing', true)).rejects.toThrow();
    expect(await captures.deleteCapture('missing')).toBe(false);
  });
});
