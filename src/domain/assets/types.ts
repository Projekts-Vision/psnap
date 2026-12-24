import type { CaptureMode, CaptureWarning, Dimensions, JobStatus } from '@/domain/capture';
import type { CaptureRequest, CaptureResult } from '@/domain/capture';
import type { SerializedError } from '@/shared/errors';

export type AssetKind =
  'image' | 'sanitized-image' | 'thumbnail' | 'logo' | 'texture' | 'export' | 'other';

export interface AssetRecord {
  id: string;
  kind: AssetKind;
  mimeType: string;
  width: number;
  height: number;
  byteSize: number;
  sha256?: string;
  sourceAssetId?: string;
  sanitized?: boolean;
  createdAt: number;
  updatedAt: number;
  metadata?: Readonly<Record<string, string | number | boolean>>;
}

export interface ThumbnailRecord {
  id: string;
  assetId: string;
  mimeType: string;
  width: number;
  height: number;
  byteSize: number;
  updatedAt: number;
}

export interface CaptureRecord {
  id: string;
  title: string;
  sourceUrl?: string;
  domain: string;
  mode: CaptureMode;
  assetIds: string[];
  primaryAssetId: string;
  thumbnailId?: string;
  cssDimensions: Dimensions;
  pixelDimensions: Dimensions;
  devicePixelRatio: number;
  strategy: string;
  tags: string[];
  favorite: boolean;
  warnings: CaptureWarning[];
  createdAt: number;
  updatedAt: number;
}

export interface ProjectRecord {
  id: string;
  name: string;
  documentId: string;
  thumbnailId?: string;
  assetIds: string[];
  tags: string[];
  favorite: boolean;
  brandKitId?: string;
  createdAt: number;
  updatedAt: number;
  revision: number;
}

export interface CollectionRecord {
  id: string;
  name: string;
  description?: string;
  color?: string;
  createdAt: number;
  updatedAt: number;
}

export type CollectionItemType = 'capture' | 'project';

export interface CollectionItemRecord {
  collectionId: string;
  itemId: string;
  itemType: CollectionItemType;
  order: number;
  addedAt: number;
}

export interface JobRecord {
  id: string;
  request: CaptureRequest;
  status: JobStatus;
  phase: string;
  percent: number;
  ownerTabId?: number;
  warnings: CaptureWarning[];
  error?: SerializedError;
  result?: CaptureResult;
  createdAt: number;
  updatedAt: number;
  completedAt?: number;
}
