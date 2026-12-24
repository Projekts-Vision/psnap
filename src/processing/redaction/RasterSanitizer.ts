import type { RedactionLayer, RedactionMode } from '@/domain/documents';
import {
  type CanvasFactory,
  clampRect,
  createImageDataSafe,
  createRasterCanvas,
  fillRegionRgba,
  get2DContext,
  type PixelRect,
  type RawRgbaBuffer,
  type RgbaTuple,
} from '@/processing/raster/ImageOps';
import {
  generateThumbnailFromImageData,
  type GeneratedThumbnail,
  type ThumbnailMimeType,
} from '@/processing/thumbnails/ThumbnailGenerator';
import {
  type EncodedImage,
  encodeImageData,
  type ExportImageFormat,
} from '@/export/encoders/ImageEncoders';

export type { RedactionMode };

export interface SanitizationMask {
  readonly id?: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly mode: RedactionMode;
  /** Hex color (#rrggbb) or RGB fallback for opaque masks. Defaults to solid black #000000. */
  readonly color?: string;
  /** When false, mask is skipped during sanitization. Defaults to true. */
  readonly visible?: boolean;
}

/**
 * Converts Studio RedactionLayer objects into sanitization masks in document pixel coordinates.
 */
export function masksFromRedactionLayers(layers: readonly RedactionLayer[]): SanitizationMask[] {
  return layers.map((layer) => ({
    id: layer.id,
    x: layer.transform.x,
    y: layer.transform.y,
    width: layer.transform.width * layer.transform.scaleX,
    height: layer.transform.height * layer.transform.scaleY,
    mode: layer.mode,
    color: layer.color,
    visible: layer.visible,
  }));
}

export interface SanitizationWarning {
  readonly code:
    'INSECURE_VISUAL_REDACTION' | 'NO_OPAQUE_MASKS' | 'EMPTY_MASK_REGION' | 'MASK_OUT_OF_BOUNDS';
  readonly maskId?: string;
  readonly message: string;
}

export interface RegionVerificationResult {
  readonly maskId?: string;
  readonly rect: PixelRect;
  readonly checkedPixels: number;
  readonly leakedPixels: number;
  readonly nonOpaquePixels: number;
  readonly mismatchedFillPixels: number;
  readonly sanitizedVariance: number;
  readonly pearsonCorrelation: number;
  readonly passed: boolean;
}

export interface SanitizationVerification {
  readonly passed: boolean;
  readonly width: number;
  readonly height: number;
  readonly totalCheckedPixels: number;
  readonly totalLeakedPixels: number;
  readonly maxCorrelation: number;
  readonly regions: readonly RegionVerificationResult[];
  readonly warnings: readonly SanitizationWarning[];
}

export interface SanitizeOptions {
  /** Solid fill color used when a mask omits color. Defaults to opaque black [0, 0, 0, 255]. */
  readonly defaultFillColor?: RgbaTuple;
  /** When true, overwrites masked RGB bytes with zeros [0, 0, 0, 255]. */
  readonly zeroRgb?: boolean;
  /**
   * When true, upgrades visual blur/pixelate regions to opaque solid masks during sanitization.
   * When false (default), warns clearly that blur/pixelate are NOT secure redactions.
   */
  readonly upgradeVisualEffectsToMask?: boolean;
  /** Tolerance for lossy re-encode verification (default 0 for strict lossless verification). */
  readonly verificationTolerance?: number;
}

export interface SanitizedRasterResult {
  readonly imageData: ImageData;
  readonly buffer: RawRgbaBuffer;
  readonly appliedMasks: readonly PixelRect[];
  readonly appliedMaskSpecs: readonly SanitizationMask[];
  readonly warnings: readonly SanitizationWarning[];
  readonly verification: SanitizationVerification;
  readonly metadataStripped: boolean;
}

export interface SanitizeAndEncodeOptions extends SanitizeOptions {
  readonly format?: ExportImageFormat;
  readonly quality?: number;
  readonly filename?: string;
  readonly jpegBackground?: string;
  readonly generateThumbnail?: boolean;
  readonly thumbnailMaxLongEdge?: number;
  readonly thumbnailMimeType?: ThumbnailMimeType;
  readonly canvasFactory?: CanvasFactory;
}

export interface SanitizedExportBundle {
  readonly sanitized: SanitizedRasterResult;
  readonly encoded: EncodedImage;
  readonly thumbnail: GeneratedThumbnail | null;
}

const DEFAULT_SOLID_FILL: RgbaTuple = [0, 0, 0, 255];

export function parseOpaqueColor(
  color?: string,
  fallback: RgbaTuple = DEFAULT_SOLID_FILL,
): RgbaTuple {
  if (!color) return [fallback[0], fallback[1], fallback[2], 255];
  const trimmed = color.trim();
  const hex6 = /^#([0-9a-f]{6})(?:[0-9a-f]{2})?$/i.exec(trimmed);
  if (hex6 && hex6[1]) {
    const val = parseInt(hex6[1], 16);
    return [(val >> 16) & 255, (val >> 8) & 255, val & 255, 255];
  }
  const hex3 = /^#([0-9a-f]{3})(?:[0-9a-f])?$/i.exec(trimmed);
  if (hex3 && hex3[1]) {
    const r = parseInt(hex3[1][0] + hex3[1][0], 16);
    const g = parseInt(hex3[1][1] + hex3[1][1], 16);
    const b = parseInt(hex3[1][2] + hex3[1][2], 16);
    return [r, g, b, 255];
  }
  const rgb = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*[\d.]+)?\s*\)$/i.exec(
    trimmed,
  );
  if (rgb) {
    return [
      Math.min(255, Number(rgb[1])),
      Math.min(255, Number(rgb[2])),
      Math.min(255, Number(rgb[3])),
      255,
    ];
  }
  return [fallback[0], fallback[1], fallback[2], 255];
}

function resolveMaskRect(mask: SanitizationMask, width: number, height: number): PixelRect {
  // Expand fractional coordinates outward so no sensitive edge pixel can leak.
  const x0 = Math.floor(mask.x);
  const y0 = Math.floor(mask.y);
  const x1 = Math.ceil(mask.x + mask.width);
  const y1 = Math.ceil(mask.y + mask.height);
  return clampRect({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 }, width, height);
}

/**
 * Verifies at the pixel level that every masked region contains no residual
 * information, alpha bleed, or correlation with the original RGBA raster.
 */
export function verifySanitizedPixels(
  originalRgba: Uint8ClampedArray,
  sanitizedRgba: Uint8ClampedArray,
  masks: readonly SanitizationMask[],
  width: number,
  height: number,
  options: {
    readonly expectedFillColor?: RgbaTuple;
    readonly tolerance?: number;
    readonly maxAllowedCorrelation?: number;
  } = {},
): SanitizationVerification {
  const expectedLength = width * height * 4;
  if (originalRgba.length !== expectedLength || sanitizedRgba.length !== expectedLength) {
    throw new RangeError(
      `RGBA buffers must have length ${expectedLength} for ${width}x${height} image`,
    );
  }

  const tolerance = Math.max(0, options.tolerance ?? 0);
  const maxAllowedCorrelation = options.maxAllowedCorrelation ?? 0.01;
  const regions: RegionVerificationResult[] = [];
  const warnings: SanitizationWarning[] = [];

  let totalCheckedPixels = 0;
  let totalLeakedPixels = 0;
  let maxCorrelation = 0;
  let allPassed = true;

  for (const mask of masks) {
    if (mask.visible === false) continue;

    if (mask.mode !== 'mask') {
      warnings.push({
        code: 'INSECURE_VISUAL_REDACTION',
        maskId: mask.id,
        message: `Redaction mode "${mask.mode}" is a visual effect only and is NOT secure redaction. Use an opaque mask.`,
      });
      allPassed = false;
      continue;
    }

    const rect = resolveMaskRect(mask, width, height);
    if (rect.width <= 0 || rect.height <= 0) {
      warnings.push({
        code: 'EMPTY_MASK_REGION',
        maskId: mask.id,
        message: 'Mask region lies outside image bounds or has zero area.',
      });
      continue;
    }

    const expectedFill =
      options.expectedFillColor ?? parseOpaqueColor(mask.color, DEFAULT_SOLID_FILL);
    const n = rect.width * rect.height;
    let sumOrig = 0;
    let sumSan = 0;
    let sumOrigSq = 0;
    let sumSanSq = 0;
    let sumProd = 0;

    let nonOpaquePixels = 0;
    let mismatchedFillPixels = 0;
    let leakedPixels = 0;

    for (let y = rect.y; y < rect.y + rect.height; y += 1) {
      const rowBase = y * width * 4;
      for (let x = rect.x; x < rect.x + rect.width; x += 1) {
        const idx = rowBase + x * 4;
        const or = originalRgba[idx] ?? 0;
        const og = originalRgba[idx + 1] ?? 0;
        const ob = originalRgba[idx + 2] ?? 0;
        const sr = sanitizedRgba[idx] ?? 0;
        const sg = sanitizedRgba[idx + 1] ?? 0;
        const sb = sanitizedRgba[idx + 2] ?? 0;
        const sa = sanitizedRgba[idx + 3] ?? 0;

        if (sa !== 255) {
          nonOpaquePixels += 1;
        }

        const fillDelta = Math.max(
          Math.abs(sr - expectedFill[0]),
          Math.abs(sg - expectedFill[1]),
          Math.abs(sb - expectedFill[2]),
        );
        if (fillDelta > tolerance) {
          mismatchedFillPixels += 1;
        }

        // Only count as leaked if original wasn't already identical to the fill color.
        const origMatchesFill =
          Math.abs(or - expectedFill[0]) <= tolerance &&
          Math.abs(og - expectedFill[1]) <= tolerance &&
          Math.abs(ob - expectedFill[2]) <= tolerance;
        if (!origMatchesFill && (fillDelta > tolerance || sa !== 255)) {
          leakedPixels += 1;
        }

        const origLum = or * 0.299 + og * 0.587 + ob * 0.114;
        const sanLum = sr * 0.299 + sg * 0.587 + sb * 0.114;
        sumOrig += origLum;
        sumSan += sanLum;
        sumOrigSq += origLum * origLum;
        sumSanSq += sanLum * sanLum;
        sumProd += origLum * sanLum;
      }
    }

    const meanOrig = sumOrig / n;
    const meanSan = sumSan / n;
    const varOrig = Math.max(0, sumOrigSq / n - meanOrig * meanOrig);
    const varSan = Math.max(0, sumSanSq / n - meanSan * meanSan);
    const cov = sumProd / n - meanOrig * meanSan;
    const denom = Math.sqrt(varOrig * varSan);
    const pearsonCorrelation = denom < 1e-9 ? 0 : Math.abs(cov / denom);

    const passed =
      nonOpaquePixels === 0 &&
      mismatchedFillPixels === 0 &&
      leakedPixels === 0 &&
      pearsonCorrelation <= maxAllowedCorrelation;

    if (!passed) allPassed = false;
    totalCheckedPixels += n;
    totalLeakedPixels += leakedPixels;
    if (pearsonCorrelation > maxCorrelation) maxCorrelation = pearsonCorrelation;

    regions.push({
      maskId: mask.id,
      rect,
      checkedPixels: n,
      leakedPixels,
      nonOpaquePixels,
      mismatchedFillPixels,
      sanitizedVariance: varSan,
      pearsonCorrelation,
      passed,
    });
  }

  return {
    passed: allPassed,
    width,
    height,
    totalCheckedPixels,
    totalLeakedPixels,
    maxCorrelation,
    regions,
    warnings,
  };
}

/**
 * Permanently overwrites redacted pixels onto a brand-new RGBA buffer and verifies
 * zero pixel leakage against the original buffer. Never mutates the source buffer.
 */
export function sanitizeRasterBuffer(
  source: RawRgbaBuffer,
  masks: readonly SanitizationMask[],
  options: SanitizeOptions = {},
): SanitizedRasterResult {
  const cleanData = new Uint8ClampedArray(source.data.length);
  cleanData.set(source.data);

  const defaultFill: RgbaTuple = options.zeroRgb
    ? [0, 0, 0, 255]
    : (options.defaultFillColor ?? DEFAULT_SOLID_FILL);
  const warnings: SanitizationWarning[] = [];
  const appliedMasks: PixelRect[] = [];
  const appliedMaskSpecs: SanitizationMask[] = [];

  for (const mask of masks) {
    if (mask.visible === false) continue;

    if (mask.mode !== 'mask') {
      if (!options.upgradeVisualEffectsToMask) {
        warnings.push({
          code: 'INSECURE_VISUAL_REDACTION',
          maskId: mask.id,
          message:
            'Blur and pixelate are visual effects only and do NOT securely redact sensitive data. Switch to an opaque solid mask for permanent sanitization.',
        });
        continue;
      }
      warnings.push({
        code: 'INSECURE_VISUAL_REDACTION',
        maskId: mask.id,
        message: `Visual "${mask.mode}" region was upgraded to a permanent opaque mask during sanitization.`,
      });
    }

    const rect = resolveMaskRect(mask, source.width, source.height);
    if (rect.width <= 0 || rect.height <= 0) {
      warnings.push({
        code: 'MASK_OUT_OF_BOUNDS',
        maskId: mask.id,
        message: 'Redaction mask lies outside raster bounds and was skipped.',
      });
      continue;
    }

    const fillColor = options.zeroRgb
      ? DEFAULT_SOLID_FILL
      : parseOpaqueColor(mask.color, defaultFill);
    fillRegionRgba(cleanData, source.width, source.height, rect, fillColor);
    appliedMasks.push(rect);
    appliedMaskSpecs.push({
      ...mask,
      mode: 'mask',
      color: `#${fillColor[0].toString(16).padStart(2, '0')}${fillColor[1].toString(16).padStart(2, '0')}${fillColor[2].toString(16).padStart(2, '0')}`,
      visible: true,
    });
  }

  if (appliedMasks.length === 0) {
    warnings.push({
      code: 'NO_OPAQUE_MASKS',
      message: 'No opaque redaction masks were applied. Original pixels remain intact.',
    });
  }

  const verification = verifySanitizedPixels(
    source.data,
    cleanData,
    appliedMaskSpecs,
    source.width,
    source.height,
    { tolerance: options.verificationTolerance ?? 0 },
  );

  // If the caller kept visual-only blur/pixelate masks without upgrading, proof cannot pass as secure.
  const hasUnupgradedVisualMask = warnings.some(
    (w) => w.code === 'INSECURE_VISUAL_REDACTION' && !options.upgradeVisualEffectsToMask,
  );
  const finalVerification: SanitizationVerification = hasUnupgradedVisualMask
    ? { ...verification, passed: false }
    : verification;

  const buffer: RawRgbaBuffer = {
    data: cleanData,
    width: source.width,
    height: source.height,
  };

  return {
    imageData: createImageDataSafe(cleanData, source.width, source.height),
    buffer,
    appliedMasks,
    appliedMaskSpecs,
    warnings,
    verification: finalVerification,
    metadataStripped: true,
  };
}

/**
 * Performs permanent pixel sanitization, re-encodes fresh pixels (dropping EXIF/metadata),
 * and regenerates a brand-new sanitized thumbnail from the clean raster only.
 */
export async function sanitizeAndEncode(
  source: ImageData,
  masks: readonly SanitizationMask[],
  options: SanitizeAndEncodeOptions = {},
): Promise<SanitizedExportBundle> {
  const sanitized = sanitizeRasterBuffer(source, masks, options);
  const format = options.format ?? 'png';

  const encoded = await encodeImageData(sanitized.imageData, {
    format,
    quality: options.quality,
    filename: options.filename ?? 'psnap-sanitized',
    jpegBackground: options.jpegBackground,
    canvasFactory: options.canvasFactory,
  });

  const shouldThumb = options.generateThumbnail ?? true;
  let thumbnail: GeneratedThumbnail | null = null;
  if (shouldThumb) {
    // Always regenerate from sanitized.imageData so no original pixels ever enter thumbnails.
    thumbnail = await generateThumbnailFromImageData(sanitized.imageData, {
      maxLongEdge: options.thumbnailMaxLongEdge,
      preferredMimeType: options.thumbnailMimeType ?? 'image/webp',
      canvasFactory: options.canvasFactory,
    });
  }

  return {
    sanitized,
    encoded,
    thumbnail,
  };
}

/**
 * Extracts raw RGBA pixels from a CanvasImageSource onto a fresh disposable canvas.
 */
export function extractImageDataFromSource(
  source: CanvasImageSource,
  width: number,
  height: number,
  canvasFactory?: CanvasFactory,
): ImageData {
  const canvas = createRasterCanvas(width, height, canvasFactory);
  try {
    const ctx = get2DContext(canvas);
    ctx.drawImage(source, 0, 0, width, height);
    return ctx.getImageData(0, 0, width, height);
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}
