import type { StudioDocument } from '@/domain/documents';
import type { AssetRegistry } from '@/editor/layers';
import { renderDocument } from '@/editor/renderer';
import {
  type EncodedImage,
  encodeCanvas,
  type ExportImageFormat,
} from '@/export/encoders/ImageEncoders';
import {
  type CanvasFactory,
  type CanvasLike,
  createRasterCanvas,
  get2DContext,
  type RawRgbaBuffer,
} from '@/processing/raster/ImageOps';
import {
  checkCanvasSafety,
  computeTileGrid,
  DEFAULT_TILE_SIZE,
  type TileRect,
} from '@/processing/raster/MemoryGuard';

export interface TiledExportProgress {
  readonly stage: 'rendering' | 'compositing' | 'encoding';
  readonly completedTiles: number;
  readonly totalTiles: number;
  readonly fraction: number;
}

export interface TiledExportOptions {
  /** Uniform scale multiplier (e.g. 1, 2, 3). Used when targetWidth/targetHeight are omitted. */
  readonly scale?: number;
  /** Optional explicit output width in pixels. */
  readonly targetWidth?: number;
  /** Optional explicit output height in pixels. */
  readonly targetHeight?: number;
  readonly format?: ExportImageFormat;
  readonly quality?: number;
  readonly filename?: string;
  readonly jpegBackground?: string;
  readonly matteColor?: string;
  /** Bundled textures keyed by textureId. */
  readonly textures?: AssetRegistry;
  /** Max tile edge in output pixels for bounded rendering (default 2048). */
  readonly maxTileSize?: number;
  /** Force tiled rendering even when the document fits within a single canvas. */
  readonly forceTiling?: boolean;
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: TiledExportProgress) => void;
  readonly canvasFactory?: CanvasFactory;
}

export interface RenderedTileBuffer {
  readonly tile: TileRect;
  readonly buffer: RawRgbaBuffer;
}

export interface TiledExportResult {
  readonly encoded: EncodedImage;
  readonly outputWidth: number;
  readonly outputHeight: number;
  readonly scale: number;
  readonly tilesRendered: number;
  readonly usedTiling: boolean;
  readonly warnings: readonly string[];
}

export function resolveExportDimensions(
  doc: StudioDocument,
  options: Pick<TiledExportOptions, 'scale' | 'targetWidth' | 'targetHeight'>,
): { outputWidth: number; outputHeight: number; zoom: number } {
  const docW = Math.max(1, doc.canvas.width);
  const docH = Math.max(1, doc.canvas.height);

  if (options.targetWidth !== undefined && options.targetHeight !== undefined) {
    const outputWidth = Math.max(1, Math.round(options.targetWidth));
    const outputHeight = Math.max(1, Math.round(options.targetHeight));
    // Contain-fit cleanly without distorting aspect ratio.
    const zoom = Math.min(outputWidth / docW, outputHeight / docH);
    return { outputWidth, outputHeight, zoom };
  }

  if (options.targetWidth !== undefined) {
    const outputWidth = Math.max(1, Math.round(options.targetWidth));
    const zoom = outputWidth / docW;
    return {
      outputWidth,
      outputHeight: Math.max(1, Math.round(docH * zoom)),
      zoom,
    };
  }

  if (options.targetHeight !== undefined) {
    const outputHeight = Math.max(1, Math.round(options.targetHeight));
    const zoom = outputHeight / docH;
    return {
      outputWidth: Math.max(1, Math.round(docW * zoom)),
      outputHeight,
      zoom,
    };
  }

  const scale =
    Number.isFinite(options.scale) && (options.scale ?? 0) > 0 ? (options.scale as number) : 1;
  return {
    outputWidth: Math.max(1, Math.round(docW * scale)),
    outputHeight: Math.max(1, Math.round(docH * scale)),
    zoom: scale,
  };
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException('Tiled export cancelled', 'AbortError');
  }
}

/**
 * Renders a StudioDocument tile-by-tile through the shared `renderDocument` pipeline
 * and invokes `onTile` for each bounded tile canvas (never retaining all tiles simultaneously).
 */
export async function renderDocumentByTiles(
  doc: StudioDocument,
  assets: AssetRegistry = {},
  options: TiledExportOptions,
  onTile: (tile: TileRect, tileCanvas: CanvasLike) => void | Promise<void>,
): Promise<{
  outputWidth: number;
  outputHeight: number;
  zoom: number;
  totalTiles: number;
  usedTiling: boolean;
}> {
  throwIfAborted(options.signal);

  const { outputWidth, outputHeight, zoom } = resolveExportDimensions(doc, options);
  const offsetX = (outputWidth - Math.max(1, doc.canvas.width) * zoom) / 2;
  const offsetY = (outputHeight - Math.max(1, doc.canvas.height) * zoom) / 2;
  const safety = checkCanvasSafety(outputWidth, outputHeight, 2);
  const requestedTile = Math.max(128, Math.floor(options.maxTileSize ?? DEFAULT_TILE_SIZE));
  const tileSize = Math.min(requestedTile, safety.recommendedTileSize);
  const shouldTile =
    Boolean(options.forceTiling) ||
    safety.requiresTiling ||
    outputWidth > requestedTile ||
    outputHeight > requestedTile;

  const tiles = shouldTile
    ? computeTileGrid(outputWidth, outputHeight, tileSize, tileSize)
    : [{ index: 0, row: 0, col: 0, x: 0, y: 0, width: outputWidth, height: outputHeight }];

  const totalTiles = tiles.length;
  for (let i = 0; i < totalTiles; i += 1) {
    throwIfAborted(options.signal);
    const tile = tiles[i];
    const tileCanvas = createRasterCanvas(tile.width, tile.height, options.canvasFactory);
    try {
      const tileCtx = get2DContext(tileCanvas);
      tileCtx.clearRect(0, 0, tile.width, tile.height);

      // Map output pixel tile back into document coordinates so adjacent tiles align with zero gaps.
      const docTileRect = {
        x: (tile.x - offsetX) / zoom,
        y: (tile.y - offsetY) / zoom,
        width: tile.width / zoom,
        height: tile.height / zoom,
      };

      renderDocument(
        tileCtx as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
        doc,
        assets,
        {
          viewport: { panX: 0, panY: 0, zoom },
          tileRect: docTileRect,
          textures: options.textures,
          includeCheckerboard: false,
          includeGuides: false,
          includeCanvasShadow: false,
        },
      );

      await onTile(tile, tileCanvas);

      options.onProgress?.({
        stage: 'rendering',
        completedTiles: i + 1,
        totalTiles,
        fraction: ((i + 1) / Math.max(1, totalTiles)) * 0.85,
      });
    } finally {
      tileCanvas.width = 0;
      tileCanvas.height = 0;
    }
  }

  return {
    outputWidth,
    outputHeight,
    zoom,
    totalTiles,
    usedTiling: shouldTile && totalTiles > 1,
  };
}

/**
 * Renders a StudioDocument to raw tile RGBA buffers for streaming/worker export
 * when the full output exceeds safe single-canvas limits.
 */
export async function exportDocumentTileBuffers(
  doc: StudioDocument,
  assets: AssetRegistry = {},
  options: TiledExportOptions = {},
): Promise<{
  outputWidth: number;
  outputHeight: number;
  scale: number;
  tiles: readonly RenderedTileBuffer[];
}> {
  const tiles: RenderedTileBuffer[] = [];
  const meta = await renderDocumentByTiles(doc, assets, options, (tile, tileCanvas) => {
    const ctx = get2DContext(tileCanvas);
    const img = ctx.getImageData(0, 0, tile.width, tile.height);
    tiles.push({
      tile,
      buffer: {
        data: new Uint8ClampedArray(img.data),
        width: tile.width,
        height: tile.height,
      },
    });
  });

  return {
    outputWidth: meta.outputWidth,
    outputHeight: meta.outputHeight,
    scale: meta.zoom,
    tiles,
  };
}

/**
 * Exports a StudioDocument at full source resolution (1x/2x/3x or custom dimensions)
 * using bounded tiles via the exact same `renderDocument` pipeline as Studio preview.
 */
export async function exportDocumentTiled(
  doc: StudioDocument,
  assets: AssetRegistry = {},
  options: TiledExportOptions = {},
): Promise<TiledExportResult> {
  throwIfAborted(options.signal);

  const { outputWidth, outputHeight, zoom } = resolveExportDimensions(doc, options);
  const safety = checkCanvasSafety(outputWidth, outputHeight, 1);
  const warnings: string[] = [];

  if (safety.exceedsSide || safety.exceedsArea) {
    throw new RangeError(
      `Export size ${outputWidth}x${outputHeight} exceeds browser single-canvas limit (${safety.reason ?? 'limit exceeded'}). Use exportDocumentTileBuffers() for segmented export.`,
    );
  }
  if (safety.exceedsMemory) {
    warnings.push(
      `Large export (${outputWidth}x${outputHeight}) rendered using bounded tiles to stay within memory budget.`,
    );
  }

  const outputCanvas = createRasterCanvas(outputWidth, outputHeight, options.canvasFactory);
  try {
    const outCtx = get2DContext(outputCanvas);
    outCtx.clearRect(0, 0, outputWidth, outputHeight);

    const meta = await renderDocumentByTiles(doc, assets, options, (tile, tileCanvas) => {
      outCtx.drawImage(tileCanvas as CanvasImageSource, tile.x, tile.y);
    });

    throwIfAborted(options.signal);
    options.onProgress?.({
      stage: 'encoding',
      completedTiles: meta.totalTiles,
      totalTiles: meta.totalTiles,
      fraction: 0.92,
    });

    const encoded = await encodeCanvas(outputCanvas, {
      format: options.format ?? 'png',
      quality: options.quality,
      filename: options.filename ?? doc.name,
      jpegBackground: options.jpegBackground,
      matteColor: options.matteColor,
      canvasFactory: options.canvasFactory,
    });

    options.onProgress?.({
      stage: 'encoding',
      completedTiles: meta.totalTiles,
      totalTiles: meta.totalTiles,
      fraction: 1,
    });

    return {
      encoded,
      outputWidth,
      outputHeight,
      scale: zoom,
      tilesRendered: meta.totalTiles,
      usedTiling: meta.usedTiling,
      warnings,
    };
  } finally {
    outputCanvas.width = 0;
    outputCanvas.height = 0;
  }
}

/**
 * Convenience helper returning raw RGBA output via the tiled exporter (for pixel-parity verification).
 */
export async function renderDocumentToRgba(
  doc: StudioDocument,
  assets: AssetRegistry = {},
  options: TiledExportOptions = {},
): Promise<RawRgbaBuffer> {
  const { outputWidth, outputHeight } = resolveExportDimensions(doc, options);
  const outputCanvas = createRasterCanvas(outputWidth, outputHeight, options.canvasFactory);
  try {
    const outCtx = get2DContext(outputCanvas);
    outCtx.clearRect(0, 0, outputWidth, outputHeight);

    await renderDocumentByTiles(doc, assets, options, (tile, tileCanvas) => {
      outCtx.drawImage(tileCanvas as CanvasImageSource, tile.x, tile.y);
    });

    const img = outCtx.getImageData(0, 0, outputWidth, outputHeight);
    return {
      data: new Uint8ClampedArray(img.data),
      width: outputWidth,
      height: outputHeight,
    };
  } finally {
    outputCanvas.width = 0;
    outputCanvas.height = 0;
  }
}
