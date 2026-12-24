/**
 * Stitches captured tile bitmaps or RGBA buffers onto OffscreenCanvas (or injected canvas factory).
 * Supports single-output and multi-chunk segmented output with zero DOM/React dependencies.
 */

import type { ChunkSlice, PlannerRect, StitchPlan, StitchPlanWarning } from './StitchPlanner';

export interface RgbaBuffer {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
}

export type TileFrameSource =
  | {
      readonly kind: 'bitmap';
      readonly bitmap: ImageBitmap;
      readonly width: number;
      readonly height: number;
    }
  | {
      readonly kind: 'rgba';
      readonly buffer: RgbaBuffer;
      readonly width: number;
      readonly height: number;
    };

export interface CapturedTile {
  readonly tileIndex: number;
  readonly frame: TileFrameSource;
  /** Optional actual scroll position used if browser clamped scroll slightly differently. */
  readonly actualScrollX?: number;
  readonly actualScrollY?: number;
}

export interface CanvasLikeContext2D {
  clearRect(x: number, y: number, w: number, h: number): void;
  drawImage(
    image: CanvasImageSource,
    sx: number,
    sy: number,
    sw: number,
    sh: number,
    dx: number,
    dy: number,
    dw: number,
    dh: number,
  ): void;
  getImageData(sx: number, sy: number, sw: number, sh: number): ImageData;
  putImageData(imageData: ImageData, dx: number, dy: number): void;
}

export interface CanvasLike {
  readonly width: number;
  readonly height: number;
  getContext(contextId: '2d'): CanvasLikeContext2D | null;
  convertToBlob?(options?: { type?: string; quality?: number }): Promise<Blob>;
}

export type CanvasFactory = (width: number, height: number) => CanvasLike;

export interface AssembledChunk {
  readonly chunkIndex: number;
  readonly row: number;
  readonly col: number;
  readonly width: number;
  readonly height: number;
  readonly rasterRect: PlannerRect;
  readonly cssRect: PlannerRect;
  readonly mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  readonly blob?: Blob;
  readonly rgba?: RgbaBuffer;
}

export interface AssembledResult {
  readonly totalWidth: number;
  readonly totalHeight: number;
  readonly segmented: boolean;
  readonly chunks: readonly AssembledChunk[];
  readonly warnings: readonly StitchPlanWarning[];
}

export interface AssembleOptions {
  readonly outputFormat?: 'png' | 'jpeg' | 'webp' | 'rgba';
  readonly quality?: number;
  readonly canvasFactory?: CanvasFactory;
  /** Exact planned raster size of each input tile frame when scaling zoom-rounded captures. */
  readonly plannedFrameSize?: { readonly width: number; readonly height: number };
  /** Automatically close ImageBitmaps passed inside tiles once drawn (default false). */
  readonly closeBitmapsAfterDraw?: boolean;
}

const DEFAULT_CANVAS_FACTORY: CanvasFactory = (width, height) => {
  if (typeof OffscreenCanvas === 'undefined') {
    throw new Error('OffscreenCanvas is unavailable in this environment; inject a canvasFactory.');
  }
  return new OffscreenCanvas(width, height) as unknown as CanvasLike;
};

function mimeForFormat(
  format: 'png' | 'jpeg' | 'webp' | 'rgba',
): 'image/png' | 'image/jpeg' | 'image/webp' {
  switch (format) {
    case 'jpeg':
      return 'image/jpeg';
    case 'webp':
      return 'image/webp';
    case 'png':
    case 'rgba':
    default:
      return 'image/png';
  }
}

/**
 * Pure RGBA blit helper that copies a clipped rectangle from source into destination.
 * Enables exact lossless stitching in environments without OffscreenCanvas (e.g. Node unit tests).
 */
export function blitRgba(
  src: RgbaBuffer,
  dst: RgbaBuffer,
  sourceRect: PlannerRect,
  destRect: PlannerRect,
): void {
  const sx0 = Math.max(0, Math.round(sourceRect.x));
  const sy0 = Math.max(0, Math.round(sourceRect.y));
  const dx0 = Math.max(0, Math.round(destRect.x));
  const dy0 = Math.max(0, Math.round(destRect.y));

  const copyW = Math.max(
    0,
    Math.min(
      Math.round(sourceRect.width),
      Math.round(destRect.width),
      src.width - sx0,
      dst.width - dx0,
    ),
  );
  const copyH = Math.max(
    0,
    Math.min(
      Math.round(sourceRect.height),
      Math.round(destRect.height),
      src.height - sy0,
      dst.height - dy0,
    ),
  );

  const rowByteLen = copyW * 4;
  for (let y = 0; y < copyH; y++) {
    const srcOffset = ((sy0 + y) * src.width + sx0) * 4;
    const dstOffset = ((dy0 + y) * dst.width + dx0) * 4;
    dst.data.set(src.data.subarray(srcOffset, srcOffset + rowByteLen), dstOffset);
  }
}

/**
 * Scales a source rect from the planned bitmap size to actual bitmap size when
 * a browser returns a slightly different raster size (e.g. zoom rounding).
 */
function scaleSourceRect(
  sourceRect: PlannerRect,
  plannedW: number,
  plannedH: number,
  actualW: number,
  actualH: number,
): PlannerRect {
  if (plannedW === actualW && plannedH === actualH) {
    return sourceRect;
  }
  const rx = actualW / Math.max(1, plannedW);
  const ry = actualH / Math.max(1, plannedH);
  const x = Math.max(0, Math.min(actualW - 1, Math.round(sourceRect.x * rx)));
  const y = Math.max(0, Math.min(actualH - 1, Math.round(sourceRect.y * ry)));
  const width = Math.max(1, Math.min(actualW - x, Math.round(sourceRect.width * rx)));
  const height = Math.max(1, Math.min(actualH - y, Math.round(sourceRect.height * ry)));
  return { x, y, width, height };
}

function createChunkRgba(chunk: ChunkSlice): RgbaBuffer {
  const width = Math.max(1, Math.round(chunk.rasterRect.width));
  const height = Math.max(1, Math.round(chunk.rasterRect.height));
  return {
    width,
    height,
    data: new Uint8ClampedArray(width * height * 4),
  };
}

/**
 * Assembles captured tiles according to a `StitchPlan`.
 * Handles both pure RGBA buffer stitching (Node/Worker/test friendly)
 * and `OffscreenCanvas` bitmap stitching.
 */
export async function assembleTiles(
  plan: StitchPlan,
  capturedTiles: readonly CapturedTile[],
  options: AssembleOptions = {},
): Promise<AssembledResult> {
  const format = options.outputFormat ?? 'png';
  const mimeType = mimeForFormat(format);
  const tileMap = new Map<number, CapturedTile>();
  for (const t of capturedTiles) {
    tileMap.set(t.tileIndex, t);
  }

  const allRgba = capturedTiles.length > 0 && capturedTiles.every((t) => t.frame.kind === 'rgba');
  const plannedTileMap = new Map(plan.tiles.map((t) => [t.index, t]));
  const adjustForActualScroll = (sourceRect: PlannerRect, tile: CapturedTile): PlannerRect => {
    const planned = plannedTileMap.get(tile.tileIndex);
    if (!planned) return sourceRect;
    const dpr = plan.devicePixelRatio || 1;
    const deltaX =
      tile.actualScrollX !== undefined
        ? Math.round((planned.scrollX - tile.actualScrollX) * dpr)
        : 0;
    const deltaY =
      tile.actualScrollY !== undefined
        ? Math.round((planned.scrollY - tile.actualScrollY) * dpr)
        : 0;
    if (deltaX === 0 && deltaY === 0) return sourceRect;
    const x = Math.max(0, Math.min(tile.frame.width - 1, sourceRect.x + deltaX));
    const y = Math.max(0, Math.min(tile.frame.height - 1, sourceRect.y + deltaY));
    return {
      x,
      y,
      width: Math.max(1, Math.min(tile.frame.width - x, sourceRect.width)),
      height: Math.max(1, Math.min(tile.frame.height - y, sourceRect.height)),
    };
  };
  const resolveSrcRect = (sourceRect: PlannerRect, tile: CapturedTile): PlannerRect => {
    const frameWidth = tile.frame.width;
    const frameHeight = tile.frame.height;
    const scaled = options.plannedFrameSize
      ? scaleSourceRect(
          sourceRect,
          options.plannedFrameSize.width,
          options.plannedFrameSize.height,
          frameWidth,
          frameHeight,
        )
      : sourceRect;
    return adjustForActualScroll(scaled, tile);
  };

  // Fast pure-RGBA path avoids canvas allocation when caller supplies RGBA buffers and asks for RGBA.
  if (allRgba && format === 'rgba') {
    const chunkBuffers = new Map<number, RgbaBuffer>();
    for (const chunk of plan.chunks) {
      chunkBuffers.set(chunk.chunkIndex, createChunkRgba(chunk));
    }

    for (const op of plan.drawOps) {
      const tile = tileMap.get(op.tileIndex);
      const dst = chunkBuffers.get(op.chunkIndex);
      if (!tile || !dst || tile.frame.kind !== 'rgba') continue;
      const safeSrc = resolveSrcRect(op.sourceRect, tile);
      blitRgba(tile.frame.buffer, dst, safeSrc, op.destRect);
    }

    const chunks: AssembledChunk[] = plan.chunks.map((chunk) => {
      const rgba = chunkBuffers.get(chunk.chunkIndex) ?? createChunkRgba(chunk);
      return {
        chunkIndex: chunk.chunkIndex,
        row: chunk.row,
        col: chunk.col,
        width: rgba.width,
        height: rgba.height,
        rasterRect: chunk.rasterRect,
        cssRect: chunk.cssRect,
        mimeType,
        rgba,
      };
    });

    return {
      totalWidth: plan.totalRasterSize.width,
      totalHeight: plan.totalRasterSize.height,
      segmented: chunks.length > 1,
      chunks,
      warnings: [...plan.warnings],
    };
  }

  const canvasFactory = options.canvasFactory ?? DEFAULT_CANVAS_FACTORY;
  const assembledChunks: AssembledChunk[] = [];

  // Group draw operations per chunk so each chunk canvas exists only while being drawn (bounded memory).
  const opsByChunk = new Map<number, (typeof plan.drawOps)[number][]>();
  for (const op of plan.drawOps) {
    const existing = opsByChunk.get(op.chunkIndex);
    if (existing) {
      existing.push(op);
    } else {
      opsByChunk.set(op.chunkIndex, [op]);
    }
  }

  try {
    for (const chunk of plan.chunks) {
      const width = Math.max(1, Math.round(chunk.rasterRect.width));
      const height = Math.max(1, Math.round(chunk.rasterRect.height));
      const canvas = canvasFactory(width, height);
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error(`Failed to acquire 2D canvas context for chunk ${chunk.chunkIndex}.`);
      }
      ctx.clearRect(0, 0, width, height);

      const chunkOps = opsByChunk.get(chunk.chunkIndex) ?? [];
      for (const op of chunkOps) {
        const tile = tileMap.get(op.tileIndex);
        if (!tile) continue;

        const safeSrc = resolveSrcRect(op.sourceRect, tile);

        if (tile.frame.kind === 'bitmap') {
          ctx.drawImage(
            tile.frame.bitmap,
            safeSrc.x,
            safeSrc.y,
            safeSrc.width,
            safeSrc.height,
            op.destRect.x,
            op.destRect.y,
            op.destRect.width,
            op.destRect.height,
          );
        } else {
          // Draw RGBA tile by clipping into a tiny temporary slice buffer.
          const sliceW = Math.max(1, Math.round(safeSrc.width));
          const sliceH = Math.max(1, Math.round(safeSrc.height));
          const slice: RgbaBuffer = {
            width: sliceW,
            height: sliceH,
            data: new Uint8ClampedArray(sliceW * sliceH * 4),
          };
          blitRgba(tile.frame.buffer, slice, safeSrc, {
            x: 0,
            y: 0,
            width: sliceW,
            height: sliceH,
          });
          const imageData =
            typeof ImageData !== 'undefined'
              ? new ImageData(new Uint8ClampedArray(slice.data), sliceW, sliceH)
              : ({ width: sliceW, height: sliceH, data: slice.data } as ImageData);
          ctx.putImageData(imageData, op.destRect.x, op.destRect.y);
        }
      }

      if (format === 'rgba') {
        const imgData = ctx.getImageData(0, 0, width, height);
        assembledChunks.push({
          chunkIndex: chunk.chunkIndex,
          row: chunk.row,
          col: chunk.col,
          width,
          height,
          rasterRect: chunk.rasterRect,
          cssRect: chunk.cssRect,
          mimeType,
          rgba: { width, height, data: imgData.data },
        });
      } else {
        if (typeof canvas.convertToBlob !== 'function') {
          throw new Error('Canvas implementation does not support convertToBlob().');
        }
        const blob = await canvas.convertToBlob({
          type: mimeType,
          quality: format === 'png' ? undefined : (options.quality ?? 0.92),
        });
        assembledChunks.push({
          chunkIndex: chunk.chunkIndex,
          row: chunk.row,
          col: chunk.col,
          width,
          height,
          rasterRect: chunk.rasterRect,
          cssRect: chunk.cssRect,
          mimeType,
          blob,
        });
      }
    }
  } finally {
    if (options.closeBitmapsAfterDraw) {
      for (const tile of capturedTiles) {
        if (tile.frame.kind === 'bitmap' && typeof tile.frame.bitmap.close === 'function') {
          tile.frame.bitmap.close();
        }
      }
    }
  }

  return {
    totalWidth: plan.totalRasterSize.width,
    totalHeight: plan.totalRasterSize.height,
    segmented: assembledChunks.length > 1,
    chunks: assembledChunks,
    warnings: [...plan.warnings],
  };
}

/**
 * Crops a single rectangle directly from a tile frame (bitmap or RGBA).
 */
export async function cropFrame(
  frame: TileFrameSource,
  sourceRect: PlannerRect,
  options: AssembleOptions = {},
): Promise<AssembledChunk> {
  const plan: StitchPlan = {
    contentCssSize: { width: sourceRect.width, height: sourceRect.height },
    totalRasterSize: { width: sourceRect.width, height: sourceRect.height },
    devicePixelRatio: 1,
    rows: 1,
    cols: 1,
    tiles: [
      {
        index: 0,
        row: 0,
        col: 0,
        scrollX: 0,
        scrollY: 0,
        sourceRect,
        destRect: { x: 0, y: 0, width: sourceRect.width, height: sourceRect.height },
        suppressFixedElements: false,
        isOriginTile: true,
        chunkIndex: 0,
      },
    ],
    chunks: [
      {
        chunkIndex: 0,
        row: 0,
        col: 0,
        rasterRect: { x: 0, y: 0, width: sourceRect.width, height: sourceRect.height },
        cssRect: { x: 0, y: 0, width: sourceRect.width, height: sourceRect.height },
        estimatedBytes: sourceRect.width * sourceRect.height * 4,
      },
    ],
    drawOps: [
      {
        tileIndex: 0,
        chunkIndex: 0,
        sourceRect,
        destRect: { x: 0, y: 0, width: sourceRect.width, height: sourceRect.height },
      },
    ],
    segmented: false,
    capped: false,
    warnings: [],
  };

  const result = await assembleTiles(plan, [{ tileIndex: 0, frame }], {
    ...options,
    plannedFrameSize: { width: frame.width, height: frame.height },
  });
  return result.chunks[0];
}
