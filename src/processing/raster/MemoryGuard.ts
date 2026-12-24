import { estimateRgbaBytes as estimateDomainRgbaBytes, formatBytes } from '@/domain/capture';

export const DEFAULT_MAX_CANVAS_SIDE = 16_384;
export const DEFAULT_MAX_CANVAS_AREA = 268_435_456;
export const DEFAULT_MEMORY_BUDGET_BYTES = 512 * 1024 * 1024;
export const DEFAULT_TILE_SIZE = 2_048;

export { formatBytes };

export interface CanvasLimits {
  readonly maxSide?: number;
  readonly maxArea?: number;
  readonly maxMemoryBytes?: number;
}

export interface CanvasSafetyCheck {
  readonly width: number;
  readonly height: number;
  readonly buffers: number;
  readonly estimatedBytes: number;
  readonly safe: boolean;
  readonly requiresTiling: boolean;
  readonly exceedsSide: boolean;
  readonly exceedsArea: boolean;
  readonly exceedsMemory: boolean;
  readonly recommendedTileSize: number;
  readonly reason?: string;
}

export interface TileRect {
  readonly index: number;
  readonly row: number;
  readonly col: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Estimates total RGBA byte footprint: width * height * 4 * simultaneous buffers.
 */
export function estimateRgbaBytes(width: number, height: number, buffers = 1): number {
  if (!Number.isFinite(width) || !Number.isFinite(height) || !Number.isFinite(buffers)) {
    throw new RangeError('Dimensions and buffer count must be finite numbers');
  }
  return estimateDomainRgbaBytes({ width, height }, buffers);
}

export function checkCanvasSafety(
  width: number,
  height: number,
  buffers = 2,
  limits: CanvasLimits = {},
): CanvasSafetyCheck {
  const maxSide = limits.maxSide ?? DEFAULT_MAX_CANVAS_SIDE;
  const maxArea = limits.maxArea ?? DEFAULT_MAX_CANVAS_AREA;
  const maxMemoryBytes = limits.maxMemoryBytes ?? DEFAULT_MEMORY_BUDGET_BYTES;

  const w = Math.max(0, Math.ceil(width));
  const h = Math.max(0, Math.ceil(height));
  const b = Math.max(1, buffers);
  const estimatedBytes = estimateRgbaBytes(w, h, b);

  const exceedsSide = w > maxSide || h > maxSide;
  const exceedsArea = w * h > maxArea;
  const exceedsMemory = estimatedBytes > maxMemoryBytes;
  const requiresTiling = exceedsSide || exceedsArea || exceedsMemory;

  // Choose a bounded square tile side that stays comfortably inside memory and area limits.
  const maxSideByMemory = Math.max(256, Math.floor(Math.sqrt(maxMemoryBytes / (4 * b))));
  const maxSideByArea = Math.max(256, Math.floor(Math.sqrt(maxArea)));
  const recommendedTileSize = Math.max(
    256,
    Math.min(DEFAULT_TILE_SIZE, maxSide, maxSideByArea, maxSideByMemory),
  );

  const reasons: string[] = [];
  if (exceedsSide) reasons.push(`side ${Math.max(w, h)}px exceeds ${maxSide}px limit`);
  if (exceedsArea) reasons.push(`area ${w * h}px exceeds ${maxArea}px limit`);
  if (exceedsMemory) {
    reasons.push(
      `estimated ${formatBytes(estimatedBytes)} exceeds ${formatBytes(maxMemoryBytes)} budget`,
    );
  }

  return {
    width: w,
    height: h,
    buffers: b,
    estimatedBytes,
    safe: !requiresTiling,
    requiresTiling,
    exceedsSide,
    exceedsArea,
    exceedsMemory,
    recommendedTileSize,
    reason: reasons.length > 0 ? reasons.join('; ') : undefined,
  };
}

/**
 * Splits a canvas area into bounded non-overlapping grid tiles.
 */
export function computeTileGrid(
  width: number,
  height: number,
  tileWidth = DEFAULT_TILE_SIZE,
  tileHeight = tileWidth,
): TileRect[] {
  const totalW = Math.max(0, Math.ceil(width));
  const totalH = Math.max(0, Math.ceil(height));
  const maxW = Math.max(1, Math.floor(tileWidth));
  const maxH = Math.max(1, Math.floor(tileHeight));

  if (totalW === 0 || totalH === 0) return [];

  const tiles: TileRect[] = [];
  let index = 0;
  let row = 0;
  for (let y = 0; y < totalH; y += maxH) {
    let col = 0;
    const h = Math.min(maxH, totalH - y);
    for (let x = 0; x < totalW; x += maxW) {
      const w = Math.min(maxW, totalW - x);
      tiles.push({ index, row, col, x, y, width: w, height: h });
      index += 1;
      col += 1;
    }
    row += 1;
  }
  return tiles;
}

export interface UrlApiLike {
  createObjectURL(blob: Blob): string;
  revokeObjectURL(url: string): void;
}

/**
 * Tracks created blob object URLs and guarantees revocation on disposal.
 */
export class ObjectUrlRegistry {
  private readonly urls = new Set<string>();
  private readonly urlApi: UrlApiLike;

  constructor(urlApi: UrlApiLike = URL) {
    this.urlApi = urlApi;
  }

  get size(): number {
    return this.urls.size;
  }

  has(url: string): boolean {
    return this.urls.has(url);
  }

  create(blob: Blob): string {
    const url = this.urlApi.createObjectURL(blob);
    this.urls.add(url);
    return url;
  }

  register(url: string): string {
    this.urls.add(url);
    return url;
  }

  revoke(url: string): boolean {
    if (!this.urls.delete(url)) return false;
    this.urlApi.revokeObjectURL(url);
    return true;
  }

  revokeAll(): number {
    const count = this.urls.size;
    for (const url of this.urls) {
      this.urlApi.revokeObjectURL(url);
    }
    this.urls.clear();
    return count;
  }

  async withObjectUrl<T>(blob: Blob, fn: (url: string) => Promise<T> | T): Promise<T> {
    const url = this.create(blob);
    try {
      return await fn(url);
    } finally {
      this.revoke(url);
    }
  }
}
