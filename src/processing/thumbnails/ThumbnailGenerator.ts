import {
  type CanvasFactory,
  type CanvasLike,
  canvasToBlob,
  createRasterCanvas,
  disposeBitmap,
  get2DContext,
} from '../raster/ImageOps';
import { ObjectUrlRegistry } from '../raster/MemoryGuard';

export const DEFAULT_THUMBNAIL_MAX_EDGE = 400;
export const DEFAULT_THUMBNAIL_QUALITY = 0.82;

export type ThumbnailMimeType = 'image/webp' | 'image/png';

export interface ThumbnailOptions {
  readonly maxLongEdge?: number;
  readonly preferredMimeType?: ThumbnailMimeType;
  readonly quality?: number;
  readonly canvasFactory?: CanvasFactory;
}

export interface GeneratedThumbnail {
  readonly blob: Blob;
  readonly mimeType: ThumbnailMimeType;
  readonly width: number;
  readonly height: number;
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  readonly byteSize: number;
}

/**
 * Computes bounded thumbnail dimensions preserving aspect ratio without upscaling.
 */
export function computeThumbnailDimensions(
  sourceWidth: number,
  sourceHeight: number,
  maxLongEdge = DEFAULT_THUMBNAIL_MAX_EDGE,
): { width: number; height: number } {
  const w = Math.max(1, Math.round(sourceWidth));
  const h = Math.max(1, Math.round(sourceHeight));
  const cap = Math.max(16, Math.round(maxLongEdge));
  const longEdge = Math.max(w, h);
  if (longEdge <= cap) {
    return { width: w, height: h };
  }
  const scale = cap / longEdge;
  return {
    width: Math.max(1, Math.round(w * scale)),
    height: Math.max(1, Math.round(h * scale)),
  };
}

async function encodeWithFallback(
  canvas: CanvasLike,
  preferred: ThumbnailMimeType,
  quality: number,
): Promise<{ blob: Blob; mimeType: ThumbnailMimeType }> {
  if (preferred === 'image/webp') {
    try {
      const blob = await canvasToBlob(canvas, 'image/webp', quality);
      if (blob.type === 'image/webp' && blob.size > 0) {
        return { blob, mimeType: 'image/webp' };
      }
    } catch {
      // Fall back to PNG when WebP encoding is unavailable.
    }
  }
  const blob = await canvasToBlob(canvas, 'image/png');
  return { blob, mimeType: 'image/png' };
}

function drawScaled(
  source: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number,
  targetWidth: number,
  targetHeight: number,
  canvasFactory?: CanvasFactory,
): CanvasLike {
  let currentSource = source;
  let curW = sourceWidth;
  let curH = sourceHeight;
  const temps: CanvasLike[] = [];

  while (curW > targetWidth * 2 || curH > targetHeight * 2) {
    const nextW = Math.max(targetWidth, Math.ceil(curW / 2));
    const nextH = Math.max(targetHeight, Math.ceil(curH / 2));
    const step = createRasterCanvas(nextW, nextH, canvasFactory);
    const sctx = get2DContext(step);
    sctx.imageSmoothingEnabled = true;
    sctx.imageSmoothingQuality = 'high';
    sctx.drawImage(currentSource, 0, 0, curW, curH, 0, 0, nextW, nextH);
    temps.push(step);
    currentSource = step as CanvasImageSource;
    curW = nextW;
    curH = nextH;
  }

  const out = createRasterCanvas(targetWidth, targetHeight, canvasFactory);
  const ctx = get2DContext(out);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(currentSource, 0, 0, curW, curH, 0, 0, targetWidth, targetHeight);

  for (const temp of temps) {
    temp.width = 0;
    temp.height = 0;
  }
  return out;
}

export async function generateThumbnailFromSource(
  source: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number,
  options: ThumbnailOptions = {},
): Promise<GeneratedThumbnail> {
  const maxLongEdge = options.maxLongEdge ?? DEFAULT_THUMBNAIL_MAX_EDGE;
  const preferredMimeType = options.preferredMimeType ?? 'image/webp';
  const quality = options.quality ?? DEFAULT_THUMBNAIL_QUALITY;
  const { width, height } = computeThumbnailDimensions(sourceWidth, sourceHeight, maxLongEdge);

  const canvas = drawScaled(
    source,
    sourceWidth,
    sourceHeight,
    width,
    height,
    options.canvasFactory,
  );
  try {
    const { blob, mimeType } = await encodeWithFallback(canvas, preferredMimeType, quality);
    return {
      blob,
      mimeType,
      width,
      height,
      sourceWidth,
      sourceHeight,
      byteSize: blob.size,
    };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

export async function generateThumbnailFromImageData(
  imageData: ImageData,
  options: ThumbnailOptions = {},
): Promise<GeneratedThumbnail> {
  const sourceCanvas = createRasterCanvas(imageData.width, imageData.height, options.canvasFactory);
  try {
    get2DContext(sourceCanvas).putImageData(imageData, 0, 0);
    return await generateThumbnailFromSource(
      sourceCanvas as CanvasImageSource,
      imageData.width,
      imageData.height,
      options,
    );
  } finally {
    sourceCanvas.width = 0;
    sourceCanvas.height = 0;
  }
}

async function decodeBlobWithImageElement(
  blob: Blob,
): Promise<{ source: HTMLImageElement; width: number; height: number; cleanup: () => void }> {
  const urls = new ObjectUrlRegistry();
  const url = urls.create(blob);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      resolve({
        source: img,
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
        cleanup: () => {
          img.src = '';
          urls.revokeAll();
        },
      });
    };
    img.onerror = () => {
      urls.revokeAll();
      reject(new Error('Failed to decode image blob for thumbnail generation'));
    };
    img.src = url;
  });
}

/**
 * Generates a bounded thumbnail from an image Blob, always releasing decoded bitmaps and URLs.
 */
export async function generateThumbnailFromBlob(
  blob: Blob,
  options: ThumbnailOptions = {},
): Promise<GeneratedThumbnail> {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(blob);
    try {
      return await generateThumbnailFromSource(bitmap, bitmap.width, bitmap.height, options);
    } finally {
      disposeBitmap(bitmap);
    }
  }

  const decoded = await decodeBlobWithImageElement(blob);
  try {
    return await generateThumbnailFromSource(
      decoded.source,
      decoded.width,
      decoded.height,
      options,
    );
  } finally {
    decoded.cleanup();
  }
}
