/**
 * Pure capture tile planning and chunk segmentation math.
 * Handles fractional DPR rounding, overlap trimming, fixed/sticky header suppression,
 * horizontal overflow (2D tiling), and safe canvas chunking (<= 16384px / memory budget).
 */

export const DEFAULT_MAX_CANVAS_SIDE = 16_384;
export const DEFAULT_MAX_CHUNK_BYTES = 128 * 1024 * 1024; // 128 MiB RGBA budget per chunk
export const DEFAULT_MAX_TOTAL_PIXELS = 268_435_456; // 256 MP safety guard

export interface PlannerDimensions {
  readonly width: number;
  readonly height: number;
}

export interface PlannerRect extends PlannerDimensions {
  readonly x: number;
  readonly y: number;
}

export interface TilePlanOptions {
  /** Total logical CSS area to capture (e.g. full document or scrollable container content). */
  readonly contentSize: PlannerDimensions;
  /** Visible CSS viewport (or container viewport) size per capture shot. */
  readonly viewportSize: PlannerDimensions;
  /** Device pixel ratio (e.g. 1, 1.25, 1.5, 2, 3). */
  readonly devicePixelRatio: number;
  /** Optional origin offset inside the content area (for region or clipped captures). */
  readonly origin?: { readonly x: number; readonly y: number };
  /** Optional CSS overlap between adjacent tiles to avoid seam artifacts (default 0). */
  readonly overlapCssPx?: number;
  /** Sticky/fixed header height in CSS px to reserve/suppress after row 0. */
  readonly stickyHeaderHeightCssPx?: number;
  /** Max raster side length per output chunk in pixels (default 16384). */
  readonly maxCanvasSide?: number;
  /** Max RGBA buffer byte budget per chunk (default 128 MiB). */
  readonly maxChunkBytes?: number;
  /** Optional hard cap on total tiles to protect against infinite scroll. */
  readonly maxTiles?: number;
  /** Include horizontal overflow columns (default true). */
  readonly captureHorizontalOverflow?: boolean;
}

export interface PlannedTile {
  readonly index: number;
  readonly row: number;
  readonly col: number;
  /** Target scroll position in CSS px (relative to scrollable origin). */
  readonly scrollX: number;
  readonly scrollY: number;
  /**
   * Source region inside the captured viewport bitmap (in raster px)
   * after overlap/header trimming and edge clamping.
   */
  readonly sourceRect: PlannerRect;
  /**
   * Destination region in the full logical stitched raster (in raster px).
   * Guaranteed contiguous with zero 1px gaps or overlapping duplicate rows.
   */
  readonly destRect: PlannerRect;
  /** Whether fixed/sticky elements should be hidden before capturing this tile. */
  readonly suppressFixedElements: boolean;
  /** True for the first tile captured at the top-left origin. */
  readonly isOriginTile: boolean;
  /** Index of the output chunk this tile belongs to (may span chunks via split slices). */
  readonly chunkIndex: number;
}

export interface ChunkSlice {
  readonly chunkIndex: number;
  readonly row: number;
  readonly col: number;
  /** Region in the full stitched raster (in raster px) covered by this chunk. */
  readonly rasterRect: PlannerRect;
  /** Region in CSS px (informational). */
  readonly cssRect: PlannerRect;
  /** Estimated RGBA buffer size in bytes for this single chunk. */
  readonly estimatedBytes: number;
}

export interface TileChunkDrawOp {
  readonly tileIndex: number;
  readonly chunkIndex: number;
  /** Source rect inside the captured tile bitmap (raster px). */
  readonly sourceRect: PlannerRect;
  /** Destination rect inside the target chunk canvas (raster px). */
  readonly destRect: PlannerRect;
}

export interface StitchPlan {
  readonly contentCssSize: PlannerDimensions;
  readonly totalRasterSize: PlannerDimensions;
  readonly devicePixelRatio: number;
  readonly rows: number;
  readonly cols: number;
  readonly tiles: readonly PlannedTile[];
  readonly chunks: readonly ChunkSlice[];
  readonly drawOps: readonly TileChunkDrawOp[];
  readonly segmented: boolean;
  readonly capped: boolean;
  readonly warnings: readonly StitchPlanWarning[];
}

export interface StitchPlanWarning {
  readonly code:
    | 'SEGMENTED_CANVAS_LIMIT'
    | 'SEGMENTED_MEMORY_BUDGET'
    | 'TILE_CAP_REACHED'
    | 'HORIZONTAL_OVERFLOW_CLAMPED'
    | 'ZERO_DIMENSION_CLAMPED';
  readonly message: string;
}

function clampPositive(value: number, fallback: number): number {
  if (!Number.isFinite(value) || value <= 0) return fallback;
  return value;
}

/**
 * Computes evenly spaced axis stops (CSS px) that cover `[origin, origin + totalSpan]`
 * using steps of `viewportSpan`, clamping the final stop so it stays within the scrollable area.
 */
function buildAxisStops(
  origin: number,
  totalSpan: number,
  viewportSpan: number,
  overlapCssPx: number,
  stickyHeaderCssPx: number,
): number[] {
  const effectiveEnd = origin + totalSpan;
  const maxScroll = Math.max(origin, effectiveEnd - viewportSpan);
  if (totalSpan <= viewportSpan) {
    return [origin];
  }

  const usableStep = Math.max(
    1,
    viewportSpan - Math.max(0, overlapCssPx) - Math.max(0, stickyHeaderCssPx),
  );
  const stops: number[] = [origin];
  let cursor = origin;

  while (cursor < maxScroll - 0.01) {
    const next = Math.min(maxScroll, cursor + usableStep);
    if (next <= cursor + 0.01) break;
    stops.push(next);
    cursor = next;
  }

  return stops;
}

/**
 * Splits a single raster axis of length `totalPx` into contiguous chunk intervals
 * `[start, start + size)` each <= `maxChunkSide`.
 */
function buildAxisChunks(
  totalPx: number,
  maxChunkSide: number,
): Array<{ start: number; size: number }> {
  const safeMax = Math.max(1, Math.floor(maxChunkSide));
  const intervals: Array<{ start: number; size: number }> = [];
  let start = 0;
  while (start < totalPx) {
    const size = Math.min(safeMax, totalPx - start);
    intervals.push({ start, size });
    start += size;
  }
  return intervals;
}

/**
 * Intersects two axis-aligned rectangles. Returns null if empty.
 */
export function intersectRects(a: PlannerRect, b: PlannerRect): PlannerRect | null {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.width, b.x + b.width);
  const y2 = Math.min(a.y + a.height, b.y + b.height);
  const width = x2 - x1;
  const height = y2 - y1;
  if (width <= 0 || height <= 0) return null;
  return { x: x1, y: y1, width, height };
}

/**
 * Estimates RGBA buffer bytes for a given raster size and buffer count.
 */
export function estimateRgbaBytes(width: number, height: number, buffers = 1): number {
  return Math.max(0, Math.round(width)) * Math.max(0, Math.round(height)) * 4 * buffers;
}

/**
 * Computes a DPR-exact region crop inside a single captured viewport frame.
 * Cumulative boundary rounding keeps alignment within <= 1 output pixel.
 */
export function planViewportCrop(
  regionCss: PlannerRect,
  viewportCss: PlannerDimensions,
  devicePixelRatio: number,
  actualBitmapSize?: PlannerDimensions,
): { sourceRect: PlannerRect; outputSize: PlannerDimensions; clipped: boolean } {
  const dpr = clampPositive(devicePixelRatio, 1);
  const clampedX = Math.max(0, Math.min(regionCss.x, viewportCss.width));
  const clampedY = Math.max(0, Math.min(regionCss.y, viewportCss.height));
  const clampedRight = Math.max(
    clampedX,
    Math.min(regionCss.x + regionCss.width, viewportCss.width),
  );
  const clampedBottom = Math.max(
    clampedY,
    Math.min(regionCss.y + regionCss.height, viewportCss.height),
  );

  const scaleX = actualBitmapSize
    ? actualBitmapSize.width / clampPositive(viewportCss.width, 1)
    : dpr;
  const scaleY = actualBitmapSize
    ? actualBitmapSize.height / clampPositive(viewportCss.height, 1)
    : dpr;

  const maxW = actualBitmapSize ? actualBitmapSize.width : Math.round(viewportCss.width * dpr);
  const maxH = actualBitmapSize ? actualBitmapSize.height : Math.round(viewportCss.height * dpr);

  const srcX = Math.max(0, Math.min(maxW, Math.round(clampedX * scaleX)));
  const srcY = Math.max(0, Math.min(maxH, Math.round(clampedY * scaleY)));
  const srcRight = Math.max(srcX + 1, Math.min(maxW, Math.round(clampedRight * scaleX)));
  const srcBottom = Math.max(srcY + 1, Math.min(maxH, Math.round(clampedBottom * scaleY)));

  const width = Math.max(1, srcRight - srcX);
  const height = Math.max(1, srcBottom - srcY);
  const clipped =
    clampedX !== regionCss.x ||
    clampedY !== regionCss.y ||
    clampedRight !== regionCss.x + regionCss.width ||
    clampedBottom !== regionCss.y + regionCss.height;

  return {
    sourceRect: { x: srcX, y: srcY, width, height },
    outputSize: { width, height },
    clipped,
  };
}

/**
 * Generates a deterministic, gap-free, overlap-trimmed stitch plan across 1D or 2D content.
 */
export function planStitch(options: TilePlanOptions): StitchPlan {
  const warnings: StitchPlanWarning[] = [];
  const dpr = clampPositive(options.devicePixelRatio, 1);
  const originX = options.origin?.x ?? 0;
  const originY = options.origin?.y ?? 0;

  let contentW = options.contentSize.width;
  let contentH = options.contentSize.height;
  if (!Number.isFinite(contentW) || contentW <= 0 || !Number.isFinite(contentH) || contentH <= 0) {
    warnings.push({
      code: 'ZERO_DIMENSION_CLAMPED',
      message: 'Content dimension was zero or invalid and was clamped to 1px.',
    });
    contentW = clampPositive(contentW, 1);
    contentH = clampPositive(contentH, 1);
  }

  const viewportW = clampPositive(options.viewportSize.width, contentW);
  const viewportH = clampPositive(options.viewportSize.height, contentH);
  const captureHorizontal = options.captureHorizontalOverflow ?? true;

  if (!captureHorizontal && contentW > viewportW) {
    warnings.push({
      code: 'HORIZONTAL_OVERFLOW_CLAMPED',
      message: `Horizontal overflow clamped from ${Math.round(contentW)}px to viewport width ${Math.round(viewportW)}px.`,
    });
    contentW = viewportW;
  }

  const totalRasterW = Math.max(1, Math.round(contentW * dpr));
  const totalRasterH = Math.max(1, Math.round(contentH * dpr));
  const viewportRasterW = Math.max(1, Math.round(viewportW * dpr));
  const viewportRasterH = Math.max(1, Math.round(viewportH * dpr));
  const overlapCss = Math.max(0, options.overlapCssPx ?? 0);
  const stickyHeaderCss = Math.max(0, options.stickyHeaderHeightCssPx ?? 0);

  const colStops = buildAxisStops(originX, contentW, viewportW, overlapCss, 0);
  const rowStops = buildAxisStops(originY, contentH, viewportH, overlapCss, stickyHeaderCss);

  let effectiveRows = rowStops.length;
  let effectiveCols = colStops.length;
  let capped = false;

  if (options.maxTiles !== undefined && options.maxTiles > 0) {
    const totalRequested = effectiveRows * effectiveCols;
    if (totalRequested > options.maxTiles) {
      capped = true;
      effectiveRows = Math.max(1, Math.floor(options.maxTiles / effectiveCols));
      if (effectiveRows * effectiveCols > options.maxTiles) {
        effectiveCols = Math.max(1, options.maxTiles);
        effectiveRows = 1;
      }
      warnings.push({
        code: 'TILE_CAP_REACHED',
        message: `Capture reached safety cap of ${options.maxTiles} tiles (${totalRequested} planned).`,
      });
    }
  }

  const maxCanvasSide = Math.max(1, Math.floor(options.maxCanvasSide ?? DEFAULT_MAX_CANVAS_SIDE));
  const maxChunkBytes = Math.max(4, Math.floor(options.maxChunkBytes ?? DEFAULT_MAX_CHUNK_BYTES));

  // Determine chunk dimensions obeying BOTH side length and RGBA byte budget.
  let chunkMaxW = Math.min(maxCanvasSide, totalRasterW);
  let chunkMaxH = Math.min(maxCanvasSide, totalRasterH);

  const segmentedByCanvas = totalRasterW > maxCanvasSide || totalRasterH > maxCanvasSide;
  let segmentedByMemory = false;

  if (estimateRgbaBytes(chunkMaxW, chunkMaxH, 1) > maxChunkBytes) {
    segmentedByMemory = true;
    const maxPixelsPerChunk = Math.max(1, Math.floor(maxChunkBytes / 4));
    chunkMaxH = Math.max(1, Math.min(chunkMaxH, Math.floor(maxPixelsPerChunk / chunkMaxW)));
    if (chunkMaxH < 1) {
      chunkMaxH = 1;
      chunkMaxW = Math.max(1, maxPixelsPerChunk);
    }
  }

  if (segmentedByCanvas) {
    warnings.push({
      code: 'SEGMENTED_CANVAS_LIMIT',
      message: `Output ${totalRasterW}x${totalRasterH}px exceeds max canvas side (${maxCanvasSide}px); segmented into safe chunks.`,
    });
  }
  if (segmentedByMemory) {
    warnings.push({
      code: 'SEGMENTED_MEMORY_BUDGET',
      message: `Output exceeds chunk RGBA memory budget (${Math.round(maxChunkBytes / (1024 * 1024))} MiB); segmented into smaller chunks.`,
    });
  }

  const colChunks = buildAxisChunks(totalRasterW, chunkMaxW);
  const rowChunks = buildAxisChunks(totalRasterH, chunkMaxH);
  const chunks: ChunkSlice[] = [];
  let chunkIndex = 0;

  for (let r = 0; r < rowChunks.length; r++) {
    const ry = rowChunks[r];
    for (let c = 0; c < colChunks.length; c++) {
      const cx = colChunks[c];
      const rasterRect: PlannerRect = {
        x: cx.start,
        y: ry.start,
        width: cx.size,
        height: ry.size,
      };
      chunks.push({
        chunkIndex,
        row: r,
        col: c,
        rasterRect,
        cssRect: {
          x: cx.start / dpr,
          y: ry.start / dpr,
          width: cx.size / dpr,
          height: ry.size / dpr,
        },
        estimatedBytes: estimateRgbaBytes(cx.size, ry.size, 1),
      });
      chunkIndex++;
    }
  }

  // Compute exact non-overlapping destination rects using cumulative boundary rounding
  // so adjacent tiles share exact integer pixel boundaries with 0 gaps / 0 dup rows.
  const tiles: PlannedTile[] = [];
  const drawOps: TileChunkDrawOp[] = [];
  let tileIndex = 0;
  let prevDestBottom = 0;

  for (let row = 0; row < effectiveRows; row++) {
    const scrollY = rowStops[row];
    const tileOriginY = Math.round((scrollY - originY) * dpr);
    const destY = row === 0 ? 0 : prevDestBottom;

    // Last row fills cleanly to totalRasterH (or capped height).
    const idealBottom =
      row === effectiveRows - 1 && !capped
        ? totalRasterH
        : Math.min(totalRasterH, tileOriginY + viewportRasterH);
    const destBottom =
      row === effectiveRows - 1 && row < rowStops.length - 1
        ? idealBottom
        : Math.max(destY + 1, idealBottom);
    const destH = Math.max(1, destBottom - destY);
    const srcY = Math.max(0, Math.min(viewportRasterH - 1, destY - tileOriginY));
    const safeSrcH = Math.max(1, Math.min(viewportRasterH - srcY, destH));

    let prevDestRight = 0;
    for (let col = 0; col < effectiveCols; col++) {
      const scrollX = colStops[col];
      const tileOriginX = Math.round((scrollX - originX) * dpr);
      const destX = col === 0 ? 0 : prevDestRight;

      const idealRight =
        col === effectiveCols - 1 && !capped
          ? totalRasterW
          : Math.min(totalRasterW, tileOriginX + viewportRasterW);
      const destRight = Math.max(destX + 1, idealRight);
      const destW = Math.max(1, destRight - destX);
      const srcX = Math.max(0, Math.min(viewportRasterW - 1, destX - tileOriginX));
      const safeSrcW = Math.max(1, Math.min(viewportRasterW - srcX, destW));

      const sourceRect: PlannerRect = {
        x: srcX,
        y: srcY,
        width: safeSrcW,
        height: safeSrcH,
      };
      const destRect: PlannerRect = {
        x: destX,
        y: destY,
        width: safeSrcW,
        height: safeSrcH,
      };

      const matchingChunks: Array<{ chunk: ChunkSlice; intersection: PlannerRect }> = [];
      for (const chunk of chunks) {
        const hit = intersectRects(destRect, chunk.rasterRect);
        if (hit) {
          matchingChunks.push({ chunk, intersection: hit });
        }
      }

      const primaryChunkIndex = matchingChunks[0]?.chunk.chunkIndex ?? 0;

      tiles.push({
        index: tileIndex,
        row,
        col,
        scrollX,
        scrollY,
        sourceRect,
        destRect,
        suppressFixedElements: row > 0 || col > 0,
        isOriginTile: row === 0 && col === 0,
        chunkIndex: primaryChunkIndex,
      });

      for (const { chunk, intersection } of matchingChunks) {
        const offsetX = intersection.x - destRect.x;
        const offsetY = intersection.y - destRect.y;
        drawOps.push({
          tileIndex,
          chunkIndex: chunk.chunkIndex,
          sourceRect: {
            x: sourceRect.x + offsetX,
            y: sourceRect.y + offsetY,
            width: intersection.width,
            height: intersection.height,
          },
          destRect: {
            x: intersection.x - chunk.rasterRect.x,
            y: intersection.y - chunk.rasterRect.y,
            width: intersection.width,
            height: intersection.height,
          },
        });
      }

      prevDestRight = destX + safeSrcW;
      tileIndex++;
    }

    prevDestBottom = destY + safeSrcH;
  }

  return {
    contentCssSize: { width: contentW, height: contentH },
    totalRasterSize: {
      width: Math.min(
        totalRasterW,
        capped
          ? (tiles[effectiveCols - 1]?.destRect.x ?? 0) +
              (tiles[effectiveCols - 1]?.destRect.width ?? totalRasterW)
          : totalRasterW,
      ),
      height: Math.min(totalRasterH, prevDestBottom),
    },
    devicePixelRatio: dpr,
    rows: effectiveRows,
    cols: effectiveCols,
    tiles,
    chunks,
    drawOps,
    segmented: chunks.length > 1,
    capped,
    warnings,
  };
}
