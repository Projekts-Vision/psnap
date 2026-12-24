import { ensureExtension, PSNAP_ERROR_CODES, PSnapError, sanitizeFilename } from '@/shared';
import {
  type CanvasFactory,
  type CanvasLike,
  canvasToBlob,
  createRasterCanvas,
  get2DContext,
} from '@/processing/raster/ImageOps';

export type ExportImageFormat = 'png' | 'jpeg' | 'webp';

export interface EncodedImage {
  readonly blob: Blob;
  readonly format: ExportImageFormat;
  readonly mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  readonly extension: '.png' | '.jpg' | '.webp';
  readonly width: number;
  readonly height: number;
  readonly byteSize: number;
  readonly filename: string;
}

export interface EncodeOptions {
  readonly format?: ExportImageFormat;
  /** Quality in [0, 1] for JPEG and WebP. Ignored for lossless PNG. */
  readonly quality?: number;
  /** Base filename (without extension or with extension — sanitized cleanly). */
  readonly filename?: string;
  /** Background RGB hex used when flattening alpha for JPEG export. Alias of matteColor. */
  readonly jpegBackground?: string;
  /** Preferred matte RGB hex used when flattening alpha for JPEG export (default '#050507'). */
  readonly matteColor?: string;
  readonly canvasFactory?: CanvasFactory;
}

const FORMAT_META: Record<
  ExportImageFormat,
  { mimeType: 'image/png' | 'image/jpeg' | 'image/webp'; extension: '.png' | '.jpg' | '.webp' }
> = {
  png: { mimeType: 'image/png', extension: '.png' },
  jpeg: { mimeType: 'image/jpeg', extension: '.jpg' },
  webp: { mimeType: 'image/webp', extension: '.webp' },
};

export function getMimeTypeForFormat(
  format: ExportImageFormat,
): 'image/png' | 'image/jpeg' | 'image/webp' {
  return FORMAT_META[format].mimeType;
}

export function buildExportFilename(
  baseName: string,
  format: ExportImageFormat,
  fallback = 'psnap-export',
): string {
  const safeStem = sanitizeFilename(baseName, { fallback });
  const ext = FORMAT_META[format].extension;
  // Normalize .jpeg to .jpg so callers never end up with photo.jpeg.jpg.
  const stripped = format === 'jpeg' ? safeStem.replace(/\.jpeg$/i, '') : safeStem;
  return ensureExtension(stripped, ext);
}

/**
 * Estimates encoded image file size from dimensions, format, and quality.
 * Heuristic only for UI preview before encoding.
 */
export function estimateEncodedBytes(
  width: number,
  height: number,
  format: ExportImageFormat,
  quality = 0.92,
  hasAlpha = false,
): number {
  const pixels = Math.max(0, width) * Math.max(0, height);
  if (pixels === 0) return 0;
  const q = Math.max(0.1, Math.min(1, quality));

  if (format === 'png') {
    const raw = pixels * (hasAlpha ? 4 : 3);
    // Typical UI screenshot PNG compresses to ~18-28% of raw bytes.
    return Math.max(1024, Math.round(raw * 0.24));
  }
  if (format === 'jpeg') {
    const bitsPerPixel = 0.35 + Math.pow(q, 2.2) * 2.4;
    return Math.max(1024, Math.round((pixels * bitsPerPixel) / 8));
  }
  const bitsPerPixel = 0.22 + Math.pow(q, 2.0) * 1.65 + (hasAlpha ? 0.3 : 0);
  return Math.max(1024, Math.round((pixels * bitsPerPixel) / 8));
}

function flattenForJpeg(
  source: CanvasLike,
  backgroundHex: string,
  canvasFactory?: CanvasFactory,
): CanvasLike {
  const flat = createRasterCanvas(source.width, source.height, canvasFactory);
  const ctx = get2DContext(flat);
  ctx.fillStyle = backgroundHex;
  ctx.fillRect(0, 0, source.width, source.height);
  ctx.drawImage(source as CanvasImageSource, 0, 0);
  return flat;
}

export async function encodeCanvas(
  canvas: CanvasLike,
  options: EncodeOptions = {},
): Promise<EncodedImage> {
  const format = options.format ?? 'png';
  const quality = Math.max(0.01, Math.min(1, options.quality ?? 0.92));
  const { mimeType, extension } = FORMAT_META[format];
  const filename = buildExportFilename(options.filename ?? 'psnap-export', format);

  let target = canvas;
  let tempFlat: CanvasLike | null = null;
  if (format === 'jpeg') {
    tempFlat = flattenForJpeg(
      canvas,
      options.matteColor ?? options.jpegBackground ?? '#050507',
      options.canvasFactory,
    );
    target = tempFlat;
  }

  try {
    const blob = await canvasToBlob(target, mimeType, format === 'png' ? undefined : quality);
    if (blob.size === 0) {
      throw new PSnapError({
        code: PSNAP_ERROR_CODES.EXPORT_FAILED,
        message: `Encoded ${format.toUpperCase()} image was empty`,
        recoverable: true,
      });
    }
    return {
      blob,
      format,
      mimeType,
      extension,
      width: canvas.width,
      height: canvas.height,
      byteSize: blob.size,
      filename,
    };
  } finally {
    if (tempFlat) {
      tempFlat.width = 0;
      tempFlat.height = 0;
    }
  }
}

export async function encodePng(
  canvas: CanvasLike,
  options: Omit<EncodeOptions, 'format'> = {},
): Promise<EncodedImage> {
  return encodeCanvas(canvas, { ...options, format: 'png' });
}

export async function encodeJpeg(
  canvas: CanvasLike,
  options: Omit<EncodeOptions, 'format'> = {},
): Promise<EncodedImage> {
  return encodeCanvas(canvas, { ...options, format: 'jpeg' });
}

export async function encodeWebp(
  canvas: CanvasLike,
  options: Omit<EncodeOptions, 'format'> = {},
): Promise<EncodedImage> {
  return encodeCanvas(canvas, { ...options, format: 'webp' });
}

export async function encodeImageData(
  imageData: ImageData,
  options: EncodeOptions = {},
): Promise<EncodedImage> {
  const canvas = createRasterCanvas(imageData.width, imageData.height, options.canvasFactory);
  try {
    get2DContext(canvas).putImageData(imageData, 0, 0);
    return await encodeCanvas(canvas, options);
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

export interface ClipboardLike {
  write(items: ClipboardItem[]): Promise<void>;
}

/**
 * Writes a PNG image Blob (or Promise<Blob>) to the system clipboard using ClipboardItem.
 * Passing a Promise lets callers invoke clipboard.write() synchronously inside a click handler
 * so user-gesture activation never expires while large exports finish encoding.
 */
export async function writePngToClipboard(
  blobOrPromise: Blob | Promise<Blob>,
  clipboard: ClipboardLike | undefined = typeof navigator !== 'undefined'
    ? navigator.clipboard
    : undefined,
): Promise<void> {
  if (!clipboard || typeof clipboard.write !== 'function' || typeof ClipboardItem !== 'function') {
    throw new PSnapError({
      code: PSNAP_ERROR_CODES.EXPORT_FAILED,
      message: 'Clipboard image writing is not supported in this context',
      recoverable: true,
    });
  }
  const validatePngBlob = (blob: Blob): Blob => {
    if (blob.type !== 'image/png') {
      throw new PSnapError({
        code: PSNAP_ERROR_CODES.VALIDATION_FAILED,
        message: `Clipboard write requires image/png, received ${blob.type || 'unknown'}`,
        recoverable: true,
      });
    }
    return blob;
  };
  const payload: Blob | Promise<Blob> =
    blobOrPromise instanceof Promise
      ? blobOrPromise.then(validatePngBlob)
      : validatePngBlob(blobOrPromise);
  const item = new ClipboardItem({ 'image/png': payload });
  await clipboard.write([item]);
}
