import type {
  AssetRecord,
  CaptureRecord,
  CollectionItemRecord,
  CollectionRecord,
  JobRecord,
  ProjectRecord,
  ThumbnailRecord,
} from '@/domain/assets';
import type { BrandKit } from '@/domain/brand-kits';
import type { StudioDocument } from '@/domain/documents';
import type { ViewportPreset } from '@/domain/presets';
import type { CaptureRecipe } from '@/domain/recipes';

/**
 * Numeric boolean flag for IndexedDB keys.
 * Raw booleans are invalid IDB keys in some engines; 0 | 1 works everywhere.
 */
export type FavoriteFlag = 0 | 1;

export function toFavoriteFlag(value: boolean): FavoriteFlag {
  return value ? 1 : 0;
}

export function fromFavoriteFlag(flag: FavoriteFlag | boolean | undefined): boolean {
  return flag === 1 || flag === true;
}

export interface AssetRow extends AssetRecord {
  blob: Blob;
}

export interface ThumbnailRow extends ThumbnailRecord {
  blob: Blob;
}

export interface CaptureRow extends Omit<CaptureRecord, 'favorite'> {
  favorite: FavoriteFlag;
}

export interface ProjectRow extends Omit<ProjectRecord, 'favorite'> {
  favorite: FavoriteFlag;
  document?: StudioDocument;
}

export interface PresetRow extends Omit<ViewportPreset, 'favorite'> {
  favorite: FavoriteFlag;
}

export type CollectionRow = CollectionRecord;
export type CollectionItemRow = CollectionItemRecord;
export type BrandKitRow = BrandKit;
export type RecipeRow = CaptureRecipe;
export type JobRow = JobRecord;

export const PSNAP_DB_STORES = {
  assets: 'id, createdAt, mimeType, byteSize',
  thumbnails: 'id, assetId, updatedAt',
  captures: 'id, createdAt, domain, mode, favorite',
  projects: 'id, updatedAt, createdAt, favorite',
  collections: 'id, name, updatedAt',
  collectionItems: '[collectionId+itemId], collectionId, itemId',
  presets: 'id, category, favorite, updatedAt',
  brandKits: 'id, name, updatedAt',
  recipes: 'id, name, updatedAt',
  jobs: 'id, status, updatedAt',
} as const;

export type PSnapStoreName = keyof typeof PSNAP_DB_STORES;

export const REQUIRED_STORE_NAMES: readonly PSnapStoreName[] = [
  'assets',
  'thumbnails',
  'captures',
  'projects',
  'collections',
  'collectionItems',
  'presets',
  'brandKits',
  'recipes',
  'jobs',
] as const;
