export interface PixelComparisonResult {
  width: number;
  height: number;
  totalPixels: number;
  diffPixelCount: number;
  diffRatio: number;
  meanAbsDelta: number;
  meanAbsDeltaPerChannel: { r: number; g: number; b: number; a: number };
  maxAbsDelta: number;
  alphaPreserved: boolean;
  mismatchBox: { x: number; y: number; width: number; height: number } | null;
}

/**
 * Compares two equal-sized RGBA buffers pixel-by-pixel for preview/export parity assertions.
 */
export function compareRgbaBuffers(
  a: Uint8ClampedArray | Uint8Array,
  b: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  channelThreshold = 0,
): PixelComparisonResult {
  const expectedLength = width * height * 4;
  if (a.length !== expectedLength || b.length !== expectedLength) {
    throw new Error(
      `Buffer size mismatch: expected ${expectedLength} bytes (${width}x${height}x4), got a=${a.length}, b=${b.length}`,
    );
  }

  let diffPixelCount = 0;
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let sumA = 0;
  let maxAbsDelta = 0;
  let alphaPreserved = true;

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      const dr = Math.abs(a[i] - b[i]);
      const dg = Math.abs(a[i + 1] - b[i + 1]);
      const db = Math.abs(a[i + 2] - b[i + 2]);
      const da = Math.abs(a[i + 3] - b[i + 3]);

      sumR += dr;
      sumG += dg;
      sumB += db;
      sumA += da;

      if (da > channelThreshold) {
        alphaPreserved = false;
      }

      const pixelMax = Math.max(dr, dg, db, da);
      if (pixelMax > maxAbsDelta) {
        maxAbsDelta = pixelMax;
      }

      if (pixelMax > channelThreshold) {
        diffPixelCount += 1;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }

  const totalPixels = width * height;
  const meanAbsDelta = totalPixels > 0 ? (sumR + sumG + sumB + sumA) / (totalPixels * 4) : 0;

  return {
    width,
    height,
    totalPixels,
    diffPixelCount,
    diffRatio: totalPixels > 0 ? diffPixelCount / totalPixels : 0,
    meanAbsDelta,
    meanAbsDeltaPerChannel: {
      r: totalPixels > 0 ? sumR / totalPixels : 0,
      g: totalPixels > 0 ? sumG / totalPixels : 0,
      b: totalPixels > 0 ? sumB / totalPixels : 0,
      a: totalPixels > 0 ? sumA / totalPixels : 0,
    },
    maxAbsDelta,
    alphaPreserved,
    mismatchBox:
      maxX >= 0 ? { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 } : null,
  };
}
