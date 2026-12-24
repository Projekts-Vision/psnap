export interface PixelDiffBoundingBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface PixelDiffOptions {
  /** Perceptual threshold in [0, 1]. Ignored when exact=true. */
  readonly threshold?: number;
  /** Strict byte-for-byte RGBA equality check. */
  readonly exact?: boolean;
  /** Color used to highlight differing pixels in heatmap output. */
  readonly highlightColor?: readonly [number, number, number, number];
  /** Opacity multiplier [0, 1] for unchanged pixels in heatmap output. */
  readonly dimUnchanged?: number;
  /** Whether to allocate and populate heatmapRgba output. */
  readonly generateHeatmap?: boolean;
}

export interface PixelDiffInput {
  readonly a: Uint8ClampedArray;
  readonly widthA: number;
  readonly heightA: number;
  readonly b: Uint8ClampedArray;
  readonly widthB: number;
  readonly heightB: number;
}

export interface PixelDiffResult {
  readonly width: number;
  readonly height: number;
  readonly widthA: number;
  readonly heightA: number;
  readonly widthB: number;
  readonly heightB: number;
  readonly dimensionMismatch: boolean;
  readonly totalPixels: number;
  readonly diffPixels: number;
  readonly diffRatio: number;
  readonly diffPercent: number;
  readonly exactMatch: boolean;
  readonly meanAbsDelta: number;
  readonly maxDelta: number;
  readonly boundingBox: PixelDiffBoundingBox | null;
  readonly heatmapRgba: Uint8ClampedArray | null;
  readonly durationMs: number;
}

const DEFAULT_HIGHLIGHT: readonly [number, number, number, number] = [248, 113, 113, 255];
// Maximum squared YIQ delta used by pixelmatch-style perceptual comparisons.
const MAX_YIQ_DELTA = 35_215;

function validateInput(input: PixelDiffInput): void {
  const expectedA = input.widthA * input.heightA * 4;
  const expectedB = input.widthB * input.heightB * 4;
  if (input.widthA < 0 || input.heightA < 0 || input.widthB < 0 || input.heightB < 0) {
    throw new RangeError('Image dimensions must be non-negative');
  }
  if (input.a.length !== expectedA) {
    throw new RangeError(
      `Buffer A length ${input.a.length} does not match ${input.widthA}x${input.heightA}x4 (${expectedA})`,
    );
  }
  if (input.b.length !== expectedB) {
    throw new RangeError(
      `Buffer B length ${input.b.length} does not match ${input.widthB}x${input.heightB}x4 (${expectedB})`,
    );
  }
}

function perceptualDelta(
  r1: number,
  g1: number,
  b1: number,
  a1: number,
  r2: number,
  g2: number,
  b2: number,
  a2: number,
): number {
  const alpha1 = a1 / 255;
  const alpha2 = a2 / 255;
  const br1 = r1 * alpha1 + 255 * (1 - alpha1);
  const bg1 = g1 * alpha1 + 255 * (1 - alpha1);
  const bb1 = b1 * alpha1 + 255 * (1 - alpha1);
  const br2 = r2 * alpha2 + 255 * (1 - alpha2);
  const bg2 = g2 * alpha2 + 255 * (1 - alpha2);
  const bb2 = b2 * alpha2 + 255 * (1 - alpha2);

  const dr = br1 - br2;
  const dg = bg1 - bg2;
  const db = bb1 - bb2;
  const y = dr * 0.29889531 + dg * 0.58662247 + db * 0.11448223;
  const i = dr * 0.59597799 - dg * 0.2741761 - db * 0.32180189;
  const q = dr * 0.21147017 - dg * 0.52261711 + db * 0.31114694;
  return 0.5053 * y * y + 0.299 * i * i + 0.1957 * q * q;
}

/**
 * Computes exact or perceptually thresholded RGBA pixel diff with mismatch bounds and heatmap.
 */
export function computePixelDiff(
  input: PixelDiffInput,
  options: PixelDiffOptions = {},
): PixelDiffResult {
  const start = typeof performance !== 'undefined' ? performance.now() : Date.now();
  validateInput(input);

  const { a, widthA, heightA, b, widthB, heightB } = input;
  const exact = options.exact ?? (options.threshold === undefined || options.threshold <= 0);
  const threshold = Math.max(0, Math.min(1, options.threshold ?? 0));
  const maxYiq = MAX_YIQ_DELTA * threshold * threshold;
  const highlight = options.highlightColor ?? DEFAULT_HIGHLIGHT;
  const dimUnchanged = Math.max(0, Math.min(1, options.dimUnchanged ?? 0.25));
  const generateHeatmap = options.generateHeatmap ?? true;

  const width = Math.max(widthA, widthB);
  const height = Math.max(heightA, heightB);
  const dimensionMismatch = widthA !== widthB || heightA !== heightB;
  const totalPixels = width * height;
  const heatmap = generateHeatmap ? new Uint8ClampedArray(totalPixels * 4) : null;

  let diffPixels = 0;
  let totalAbsDelta = 0;
  let maxDelta = 0;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y += 1) {
    const inA_y = y < heightA;
    const inB_y = y < heightB;

    for (let x = 0; x < width; x += 1) {
      const inA = inA_y && x < widthA;
      const inB = inB_y && x < widthB;
      const outIdx = (y * width + x) * 4;

      if (!inA || !inB) {
        diffPixels += 1;
        maxDelta = 255;
        totalAbsDelta += 255 * 4;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
        if (heatmap) {
          heatmap[outIdx] = highlight[0];
          heatmap[outIdx + 1] = highlight[1];
          heatmap[outIdx + 2] = highlight[2];
          heatmap[outIdx + 3] = highlight[3];
        }
        continue;
      }

      const idxA = (y * widthA + x) * 4;
      const idxB = (y * widthB + x) * 4;
      const r1 = a[idxA] ?? 0;
      const g1 = a[idxA + 1] ?? 0;
      const b1 = a[idxA + 2] ?? 0;
      const a1 = a[idxA + 3] ?? 0;
      const r2 = b[idxB] ?? 0;
      const g2 = b[idxB + 1] ?? 0;
      const b2 = b[idxB + 2] ?? 0;
      const a2 = b[idxB + 3] ?? 0;

      const dr = Math.abs(r1 - r2);
      const dg = Math.abs(g1 - g2);
      const db = Math.abs(b1 - b2);
      const da = Math.abs(a1 - a2);
      const pixelSum = dr + dg + db + da;
      const pixelMax = Math.max(dr, dg, db, da);

      totalAbsDelta += pixelSum;
      if (pixelMax > maxDelta) maxDelta = pixelMax;

      const isDifferent =
        pixelSum > 0 && (exact || perceptualDelta(r1, g1, b1, a1, r2, g2, b2, a2) > maxYiq);

      if (isDifferent) {
        diffPixels += 1;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
        if (heatmap) {
          heatmap[outIdx] = highlight[0];
          heatmap[outIdx + 1] = highlight[1];
          heatmap[outIdx + 2] = highlight[2];
          heatmap[outIdx + 3] = highlight[3];
        }
      } else if (heatmap) {
        // Greyscale dimmed base pixel so highlighted differences pop clearly.
        const lum = Math.round(r1 * 0.299 + g1 * 0.587 + b1 * 0.114);
        heatmap[outIdx] = lum;
        heatmap[outIdx + 1] = lum;
        heatmap[outIdx + 2] = lum;
        heatmap[outIdx + 3] = Math.round(a1 * dimUnchanged);
      }
    }
  }

  const end = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const diffRatio = totalPixels === 0 ? 0 : diffPixels / totalPixels;
  const meanAbsDelta = totalPixels === 0 ? 0 : totalAbsDelta / (totalPixels * 4);
  const boundingBox: PixelDiffBoundingBox | null =
    maxX >= 0 && maxY >= 0
      ? { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 }
      : null;

  return {
    width,
    height,
    widthA,
    heightA,
    widthB,
    heightB,
    dimensionMismatch,
    totalPixels,
    diffPixels,
    diffRatio,
    diffPercent: diffRatio * 100,
    exactMatch: !dimensionMismatch && diffPixels === 0 && maxDelta === 0,
    meanAbsDelta,
    maxDelta,
    boundingBox,
    heatmapRgba: heatmap,
    durationMs: Math.max(0, end - start),
  };
}
