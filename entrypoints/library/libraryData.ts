import type { CaptureRecord, CollectionRecord, ProjectRecord } from '@/domain/assets';
import type { BrandKit } from '@/domain/brand-kits';
import type { ViewportPreset } from '@/domain/presets';
import type { CaptureRecipe } from '@/domain/recipes';
import type { LibraryCardItem } from '@/features/library';
import {
  exportProjectArchive,
  getStorageUsage,
  type StorageUsageReport,
} from '@/storage/maintenance';
import {
  AssetRepository,
  BrandKitRepository,
  CaptureRepository,
  CollectionRepository,
  PreferencesStore,
  PresetRepository,
  ProjectRepository,
  RecipeRepository,
  ThumbnailRepository,
  type Preferences,
} from '@/storage/repositories';

export const assetsRepo = new AssetRepository();
export const thumbnailsRepo = new ThumbnailRepository();
export const capturesRepo = new CaptureRepository();
export const projectsRepo = new ProjectRepository();
export const collectionsRepo = new CollectionRepository();
export const presetsRepo = new PresetRepository();
export const brandKitsRepo = new BrandKitRepository();
export const recipesRepo = new RecipeRepository();

export function createPreferencesStore(): PreferencesStore {
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    return new PreferencesStore();
  }
  const fallbackArea = {
    async get(keys: string | string[]) {
      const result: Record<string, unknown> = {};
      for (const key of Array.isArray(keys) ? keys : [keys]) {
        const raw = window.localStorage.getItem(key);
        if (raw) {
          try {
            result[key] = JSON.parse(raw) as unknown;
          } catch {
            // Ignore malformed local fallback entry.
          }
        }
      }
      return result;
    },
    async set(items: Record<string, unknown>) {
      for (const [key, value] of Object.entries(items)) {
        window.localStorage.setItem(key, JSON.stringify(value));
      }
    },
    async remove(keys: string | string[]) {
      for (const key of Array.isArray(keys) ? keys : [keys]) {
        window.localStorage.removeItem(key);
      }
    },
  };
  return new PreferencesStore(fallbackArea);
}

export interface LibrarySnapshot {
  captures: CaptureRecord[];
  projects: ProjectRecord[];
  assetByteSizes: Record<string, number>;
  collections: CollectionRecord[];
  collectionCounts: Record<string, number>;
  collectionMembership: Record<string, string[]>;
  presets: ViewportPreset[];
  brandKits: BrandKit[];
  recipes: CaptureRecipe[];
  preferences: Preferences;
  storage: StorageUsageReport;
}

export async function loadLibrarySnapshot(prefsStore: PreferencesStore): Promise<LibrarySnapshot> {
  await Promise.all([presetsRepo.seedBuiltIns(), brandKitsRepo.seedStarters()]);

  const [captures, projects, assetSizesMap, collections, presets, brandKits, recipes, preferences] =
    await Promise.all([
      capturesRepo.listAll(),
      projectsRepo.listProjects({ sortBy: 'updatedAt', sortDir: 'desc' }),
      assetsRepo.listAssetSizes(),
      collectionsRepo.listCollections(),
      presetsRepo.listPresets(),
      brandKitsRepo.listBrandKits(),
      recipesRepo.listRecipes(),
      prefsStore.get(),
    ]);

  const assetByteSizes: Record<string, number> = {};
  for (const [id, byteSize] of assetSizesMap) {
    assetByteSizes[id] = byteSize;
  }

  const collectionCounts: Record<string, number> = {};
  const collectionMembership: Record<string, string[]> = {};
  await Promise.all(
    collections.map(async (col) => {
      const items = await collectionsRepo.listItems(col.id);
      collectionCounts[col.id] = items.length;
      collectionMembership[col.id] = items.map((i) => i.itemId);
    }),
  );

  const storage = await getStorageUsage(undefined, preferences.storageBudgetMb);

  return {
    captures,
    projects,
    assetByteSizes,
    collections,
    collectionCounts,
    collectionMembership,
    presets,
    brandKits,
    recipes,
    preferences,
    storage,
  };
}

export function captureToCardItem(
  capture: CaptureRecord,
  assetByteSizes: Readonly<Record<string, number>> = {},
): LibraryCardItem {
  return {
    id: capture.id,
    itemType: 'capture',
    name: capture.title,
    typeLabel: capture.mode,
    mode: capture.mode,
    width: capture.pixelDimensions.width,
    height: capture.pixelDimensions.height,
    createdAt: capture.createdAt,
    updatedAt: capture.updatedAt,
    favorite: capture.favorite,
    tags: capture.tags,
    thumbnailAssetId: capture.primaryAssetId,
    byteSize: assetByteSizes[capture.primaryAssetId] ?? 0,
    domain: capture.domain,
  };
}

export function projectToCardItem(
  project: ProjectRecord,
  assetByteSizes: Readonly<Record<string, number>> = {},
): LibraryCardItem {
  const totalBytes = project.assetIds.reduce((sum, id) => sum + (assetByteSizes[id] ?? 0), 0);
  return {
    id: project.id,
    itemType: 'project',
    name: project.name,
    typeLabel: 'project',
    mode: 'project',
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
    favorite: project.favorite,
    tags: project.tags,
    thumbnailAssetId: project.assetIds[0],
    byteSize: totalBytes,
    domain: 'studio',
  };
}

export async function loadThumbnailBlobForAsset(assetId: string): Promise<Blob | null> {
  const thumb = await thumbnailsRepo.getByAssetId(assetId);
  if (thumb?.blob) return thumb.blob;
  const assetBlob = await assetsRepo.getAssetBlob(assetId);
  return assetBlob ?? null;
}

export function downloadBytes(bytes: Uint8Array, filename: string, mimeType: string): void {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: mimeType });
  downloadBlob(blob, filename);
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function openExtensionPage(path: string, newTab = false): void {
  const target =
    typeof chrome !== 'undefined' && chrome.runtime?.getURL ? chrome.runtime.getURL(path) : path;
  if (newTab && typeof chrome !== 'undefined' && chrome.tabs?.create) {
    void chrome.tabs.create({ url: target }).catch(() => {
      window.location.href = target;
    });
    return;
  }
  window.location.href = target;
}

export function openStudioItem(item: { itemType: 'capture' | 'project'; id: string }): void {
  const param =
    item.itemType === 'project'
      ? `projectId=${encodeURIComponent(item.id)}`
      : `captureId=${encodeURIComponent(item.id)}`;
  openExtensionPage(`studio.html?${param}`, true);
}

export async function copyLibraryItemPng(item: LibraryCardItem): Promise<void> {
  if (item.itemType !== 'capture') {
    throw new Error('Only capture assets can be copied directly as PNG.');
  }
  if (typeof navigator === 'undefined' || !navigator.clipboard?.write) {
    throw new Error('Clipboard image write is not supported in this browser context.');
  }

  const getPngBlob = async (): Promise<Blob> => {
    const capture = await capturesRepo.getCapture(item.id);
    if (!capture) throw new Error('Capture record was not found.');
    const blob = await assetsRepo.getAssetBlob(capture.primaryAssetId);
    if (!blob) throw new Error('Image asset blob is missing from local storage.');
    if (blob.type === 'image/png') return blob;

    const bitmap = await createImageBitmap(blob);
    const canvas = document.createElement('canvas');
    try {
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Could not acquire 2D canvas context to convert PNG.');
      ctx.drawImage(bitmap, 0, 0);
      return await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((out) => {
          if (out) resolve(out);
          else reject(new Error('Could not encode PNG for clipboard.'));
        }, 'image/png');
      });
    } finally {
      bitmap.close();
      canvas.width = 0;
      canvas.height = 0;
    }
  };

  if (typeof ClipboardItem !== 'undefined') {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': getPngBlob() })]);
  } else {
    throw new Error('ClipboardItem API is unavailable in this browser.');
  }
}

export async function exportLibraryItem(item: LibraryCardItem): Promise<void> {
  if (item.itemType === 'project') {
    const archive = await exportProjectArchive(undefined, item.id);
    const safeName = item.name.replace(/[^a-zA-Z0-9._-]+/g, '-').slice(0, 60) || 'project';
    downloadBytes(archive, `${safeName}.psnap`, 'application/zip');
    return;
  }
  const capture = await capturesRepo.getCapture(item.id);
  if (!capture) return;
  const blob = await assetsRepo.getAssetBlob(capture.primaryAssetId);
  if (!blob) return;
  const ext = blob.type.includes('jpeg') ? 'jpg' : blob.type.includes('webp') ? 'webp' : 'png';
  const safeName = capture.title.replace(/[^a-zA-Z0-9._-]+/g, '-').slice(0, 60) || 'capture';
  downloadBlob(blob, `${safeName}.${ext}`);
}
