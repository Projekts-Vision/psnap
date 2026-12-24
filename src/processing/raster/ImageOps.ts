export interface PixelRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export type RgbaTuple = readonly [number, number, number, number];

export type CanvasLike = OffscreenCanvas | HTMLCanvasElement;
export type Context2DLike = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;
export type CanvasFactory = (width: number, height: number) => CanvasLike;

export interface RawRgbaBuffer {
  readonly data: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
}

export function createImageDataSafe(
  data: Uint8ClampedArray,
  width: number,
  height: number,
): ImageData {
  const expected = width * height * 4;
  if (data.length !== expected) {
    throw new RangeError(
      `Expected ${expected} RGBA bytes for ${width}x${height}, got ${data.length}`,
    );
  }
  if (typeof ImageData === 'function') {
    const copy = new Uint8ClampedArray(data.length);
    copy.set(data);
    return new ImageData(copy, width, height);
  }
  return {
    data,
    width,
    height,
    colorSpace: 'srgb',
  } as ImageData;
}

export function createRasterCanvas(
  width: number,
  height: number,
  factory?: CanvasFactory,
): CanvasLike {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  if (factory) return factory(w, h);
  if (typeof OffscreenCanvas !== 'undefined') {
    return new OffscreenCanvas(w, h);
  }
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    return canvas;
  }
  throw new Error('No Canvas implementation available in this environment');
}

export function get2DContext(
  canvas: CanvasLike,
  options?: CanvasRenderingContext2DSettings,
): Context2DLike {
  const ctx = canvas.getContext('2d', options) as Context2DLike | null;
  if (!ctx) {
    throw new Error('Failed to acquire 2D canvas rendering context');
  }
  return ctx;
}

export function clampRect(rect: PixelRect, width: number, height: number): PixelRect {
  const x0 = Math.max(0, Math.min(width, Math.floor(rect.x)));
  const y0 = Math.max(0, Math.min(height, Math.floor(rect.y)));
  const x1 = Math.max(x0, Math.min(width, Math.ceil(rect.x + rect.width)));
  const y1 = Math.max(y0, Math.min(height, Math.ceil(rect.y + rect.height)));
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/**
 * Crops raw RGBA bytes without canvas premultiplication drift.
 */
export function cropRgba(source: RawRgbaBuffer, rect: PixelRect): RawRgbaBuffer {
  const clamped = clampRect(rect, source.width, source.height);
  const out = new Uint8ClampedArray(clamped.width * clamped.height * 4);
  const srcStride = source.width * 4;
  const dstStride = clamped.width * 4;

  for (let row = 0; row < clamped.height; row += 1) {
    const srcStart = (clamped.y + row) * srcStride + clamped.x * 4;
    out.set(source.data.subarray(srcStart, srcStart + dstStride), row * dstStride);
  }

  return { data: out, width: clamped.width, height: clamped.height };
}

export function cropImageData(source: ImageData, rect: PixelRect): ImageData {
  const cropped = cropRgba(source, rect);
  if (cropped.width === 0 || cropped.height === 0) {
    throw new RangeError('Crop rectangle produces an empty image');
  }
  return createImageDataSafe(cropped.data, cropped.width, cropped.height);
}

/**
 * Pure RGBA bilinear resampler with step-down halving for sharp downscales.
 */
export function resizeRgbaBilinear(
  source: RawRgbaBuffer,
  targetWidth: number,
  targetHeight: number,
): RawRgbaBuffer {
  const dstW = Math.max(1, Math.round(targetWidth));
  const dstH = Math.max(1, Math.round(targetHeight));
  if (source.width === dstW && source.height === dstH) {
    return { data: new Uint8ClampedArray(source.data), width: dstW, height: dstH };
  }

  let current: RawRgbaBuffer = source;
  // Step down by half when shrinking more than 2x to avoid aliasing artifacts.
  while (current.width > dstW * 2 || current.height > dstH * 2) {
    const nextW = Math.max(dstW, Math.ceil(current.width / 2));
    const nextH = Math.max(dstH, Math.ceil(current.height / 2));
    current = bilinearPass(current, nextW, nextH);
  }

  return bilinearPass(current, dstW, dstH);
}

function bilinearPass(src: RawRgbaBuffer, dstW: number, dstH: number): RawRgbaBuffer {
  const out = new Uint8ClampedArray(dstW * dstH * 4);
  const scaleX = src.width / dstW;
  const scaleY = src.height / dstH;

  for (let y = 0; y < dstH; y += 1) {
    const sy = Math.min(src.height - 1, Math.max(0, (y + 0.5) * scaleY - 0.5));
    const y0 = Math.floor(sy);
    const y1 = Math.min(src.height - 1, y0 + 1);
    const fy = sy - y0;

    for (let x = 0; x < dstW; x += 1) {
      const sx = Math.min(src.width - 1, Math.max(0, (x + 0.5) * scaleX - 0.5));
      const x0 = Math.floor(sx);
      const x1 = Math.min(src.width - 1, x0 + 1);
      const fx = sx - x0;

      const i00 = (y0 * src.width + x0) * 4;
      const i10 = (y0 * src.width + x1) * 4;
      const i01 = (y1 * src.width + x0) * 4;
      const i11 = (y1 * src.width + x1) * 4;
      const dst = (y * dstW + x) * 4;

      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      for (let c = 0; c < 4; c += 1) {
        out[dst + c] = Math.round(
          (src.data[i00 + c] ?? 0) * w00 +
            (src.data[i10 + c] ?? 0) * w10 +
            (src.data[i01 + c] ?? 0) * w01 +
            (src.data[i11 + c] ?? 0) * w11,
        );
      }
    }
  }

  return { data: out, width: dstW, height: dstH };
}

/**
 * Resizes ImageData using step-down high-quality canvas drawing when available,
 * falling back to pure RGBA bilinear resampling in headless test runtimes.
 */
export function resizeImageData(
  source: ImageData,
  targetWidth: number,
  targetHeight: number,
  canvasFactory?: CanvasFactory,
): ImageData {
  const dstW = Math.max(1, Math.round(targetWidth));
  const dstH = Math.max(1, Math.round(targetHeight));
  if (source.width === dstW && source.height === dstH) {
    return createImageDataSafe(new Uint8ClampedArray(source.data), dstW, dstH);
  }

  const canUseCanvas =
    Boolean(canvasFactory) ||
    typeof OffscreenCanvas !== 'undefined' ||
    typeof document !== 'undefined';

  if (canUseCanvas) {
    try {
      let current = createRasterCanvas(source.width, source.height, canvasFactory);
      get2DContext(current).putImageData(source, 0, 0);

      let curW = source.width;
      let curH = source.height;
      while (curW > dstW * 2 || curH > dstH * 2) {
        const nextW = Math.max(dstW, Math.ceil(curW / 2));
        const nextH = Math.max(dstH, Math.ceil(curH / 2));
        const next = createRasterCanvas(nextW, nextH, canvasFactory);
        const nctx = get2DContext(next);
        nctx.imageSmoothingEnabled = true;
        nctx.imageSmoothingQuality = 'high';
        nctx.drawImage(current as CanvasImageSource, 0, 0, curW, curH, 0, 0, nextW, nextH);
        current = next;
        curW = nextW;
        curH = nextH;
      }

      const finalCanvas = createRasterCanvas(dstW, dstH, canvasFactory);
      const fctx = get2DContext(finalCanvas);
      fctx.imageSmoothingEnabled = true;
      fctx.imageSmoothingQuality = 'high';
      fctx.drawImage(current as CanvasImageSource, 0, 0, curW, curH, 0, 0, dstW, dstH);
      return fctx.getImageData(0, 0, dstW, dstH);
    } catch {
      // Fall back to pure RGBA resampling if the host runtime lacks a real 2D backing store (e.g. jsdom).
    }
  }

  const resampled = resizeRgbaBilinear(source, dstW, dstH);
  return createImageDataSafe(resampled.data, resampled.width, resampled.height);
}

/**
 * Copies a tile buffer onto a destination RGBA buffer at exact pixel coordinates.
 */
export function stitchTileRgba(
  destination: RawRgbaBuffer,
  tile: RawRgbaBuffer,
  destX: number,
  destY: number,
): void {
  const ox = Math.round(destX);
  const oy = Math.round(destY);
  const srcStartX = Math.max(0, -ox);
  const srcStartY = Math.max(0, -oy);
  const dstStartX = Math.max(0, ox);
  const dstStartY = Math.max(0, oy);

  const copyW = Math.min(tile.width - srcStartX, destination.width - dstStartX);
  const copyH = Math.min(tile.height - srcStartY, destination.height - dstStartY);
  if (copyW <= 0 || copyH <= 0) return;

  const srcStride = tile.width * 4;
  const dstStride = destination.width * 4;
  const rowBytes = copyW * 4;

  for (let row = 0; row < copyH; row += 1) {
    const sIdx = (srcStartY + row) * srcStride + srcStartX * 4;
    const dIdx = (dstStartY + row) * dstStride + dstStartX * 4;
    destination.data.set(tile.data.subarray(sIdx, sIdx + rowBytes), dIdx);
  }
}

export function stitchTiles(
  width: number,
  height: number,
  tiles: readonly { buffer: RawRgbaBuffer; x: number; y: number }[],
  background: RgbaTuple = [0, 0, 0, 0],
): RawRgbaBuffer {
  const data = new Uint8ClampedArray(width * height * 4);
  if (background[0] !== 0 || background[1] !== 0 || background[2] !== 0 || background[3] !== 0) {
    for (let i = 0; i < data.length; i += 4) {
      data[i] = background[0];
      data[i + 1] = background[1];
      data[i + 2] = background[2];
      data[i + 3] = background[3];
    }
  }
  const dest: RawRgbaBuffer = { data, width, height };
  for (const tile of tiles) {
    stitchTileRgba(dest, tile.buffer, tile.x, tile.y);
  }
  return dest;
}

export function hasTransparency(rgba: Uint8ClampedArray): boolean {
  for (let i = 3; i < rgba.length; i += 4) {
    if ((rgba[i] ?? 255) < 255) return true;
  }
  return false;
}

export function isRegionOpaque(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  rect: PixelRect,
): boolean {
  const clamped = clampRect(rect, width, height);
  for (let y = clamped.y; y < clamped.y + clamped.height; y += 1) {
    for (let x = clamped.x; x < clamped.x + clamped.width; x += 1) {
      const idx = (y * width + x) * 4 + 3;
      if ((rgba[idx] ?? 0) !== 255) return false;
    }
  }
  return true;
}

export function getPixelRgba(
  rgba: Uint8ClampedArray,
  width: number,
  x: number,
  y: number,
): RgbaTuple {
  const idx = (y * width + x) * 4;
  return [rgba[idx] ?? 0, rgba[idx + 1] ?? 0, rgba[idx + 2] ?? 0, rgba[idx + 3] ?? 0];
}

export function fillRegionRgba(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  rect: PixelRect,
  color: RgbaTuple,
): number {
  const clamped = clampRect(rect, width, height);
  let count = 0;
  for (let y = clamped.y; y < clamped.y + clamped.height; y += 1) {
    const rowOffset = y * width * 4;
    for (let x = clamped.x; x < clamped.x + clamped.width; x += 1) {
      const idx = rowOffset + x * 4;
      rgba[idx] = color[0];
      rgba[idx + 1] = color[1];
      rgba[idx + 2] = color[2];
      rgba[idx + 3] = color[3];
      count += 1;
    }
  }
  return count;
}

export function disposeBitmap(bitmap: unknown): void {
  if (
    bitmap !== null &&
    typeof bitmap === 'object' &&
    'close' in bitmap &&
    typeof (bitmap as { close: unknown }).close === 'function'
  ) {
    (bitmap as { close: () => void }).close();
  }
}

export async function canvasToBlob(
  canvas: CanvasLike,
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp' = 'image/png',
  quality?: number,
): Promise<Blob> {
  if ('convertToBlob' in canvas && typeof canvas.convertToBlob === 'function') {
    const options: ImageEncodeOptions = { type: mimeType };
    if (quality !== undefined && mimeType !== 'image/png') {
      options.quality = Math.max(0, Math.min(1, quality));
    }
    return canvas.convertToBlob(options);
  }

  return new Promise<Blob>((resolve, reject) => {
    (canvas as HTMLCanvasElement).toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error(`Failed to encode canvas as ${mimeType}`));
      },
      mimeType,
      mimeType === 'image/png' ? undefined : quality,
    );
  });
}
