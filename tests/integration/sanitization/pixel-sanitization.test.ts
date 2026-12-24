import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import {
  sanitizeRasterBuffer,
  verifySanitizedPixels,
  type SanitizationMask,
} from '@/processing/redaction/RasterSanitizer';

function buildSensitivePng(width: number, height: number): PNG {
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * 4;
      const inSecretZone = x >= 8 && x < 28 && y >= 6 && y < 18;
      if (inSecretZone) {
        // High-entropy bright sensitive stripe pattern (distinct from solid #000000 / #111111 mask)
        png.data[idx] = (x * 19 + y * 13) % 256;
        png.data[idx + 1] = 200;
        png.data[idx + 2] = (x * 7 + 90) % 256;
        png.data[idx + 3] = 255;
      } else {
        // Safe surrounding pixels
        png.data[idx] = 24;
        png.data[idx + 1] = 28;
        png.data[idx + 2] = 42;
        png.data[idx + 3] = 255;
      }
    }
  }
  return png;
}

describe('Privacy Shield — Pixel-level permanent sanitization (pngjs round-trip)', () => {
  it('removes 100% of original sensitive pixels across PNG re-encode while preserving surrounding pixels', () => {
    const srcPng = buildSensitivePng(40, 24);
    const srcBytes = PNG.sync.write(srcPng);
    const decodedSrc = PNG.sync.read(srcBytes);
    const originalCopy = new Uint8ClampedArray(decodedSrc.data);

    const masks: SanitizationMask[] = [
      { id: 'secret-card', x: 8, y: 6, width: 20, height: 12, mode: 'mask', color: '#050507' },
    ];

    const result = sanitizeRasterBuffer(
      {
        data: new Uint8ClampedArray(decodedSrc.data),
        width: decodedSrc.width,
        height: decodedSrc.height,
      },
      masks,
    );

    expect(result.verification.passed).toBe(true);
    expect(result.verification.totalLeakedPixels).toBe(0);
    expect(result.verification.maxCorrelation).toBeLessThan(1e-6);
    expect(result.metadataStripped).toBe(true);

    // Re-encode sanitized raster to fresh PNG and read back via pngjs (simulates export/thumbnail persistence).
    const sanitizedPng = new PNG({ width: decodedSrc.width, height: decodedSrc.height });
    sanitizedPng.data.set(result.buffer.data);
    const roundTripped = PNG.sync.read(PNG.sync.write(sanitizedPng));

    const roundTripVerify = verifySanitizedPixels(
      originalCopy,
      new Uint8ClampedArray(roundTripped.data),
      masks,
      decodedSrc.width,
      decodedSrc.height,
    );
    expect(roundTripVerify.passed).toBe(true);
    expect(roundTripVerify.totalLeakedPixels).toBe(0);

    // Direct pngjs pixel-by-pixel assertion inside and outside mask.
    for (let y = 0; y < decodedSrc.height; y += 1) {
      for (let x = 0; x < decodedSrc.width; x += 1) {
        const idx = (y * decodedSrc.width + x) * 4;
        const inMask = x >= 8 && x < 28 && y >= 6 && y < 18;
        if (inMask) {
          expect(roundTripped.data[idx]).toBe(0x05);
          expect(roundTripped.data[idx + 1]).toBe(0x05);
          expect(roundTripped.data[idx + 2]).toBe(0x07);
          expect(roundTripped.data[idx + 3]).toBe(255);
        } else {
          expect(roundTripped.data[idx]).toBe(originalCopy[idx]);
          expect(roundTripped.data[idx + 1]).toBe(originalCopy[idx + 1]);
          expect(roundTripped.data[idx + 2]).toBe(originalCopy[idx + 2]);
          expect(roundTripped.data[idx + 3]).toBe(originalCopy[idx + 3]);
        }
      }
    }
  });

  it('expands fractional mask coordinates outward so edge sensitive pixels cannot leak', () => {
    const srcPng = buildSensitivePng(40, 24);
    const src = new Uint8ClampedArray(srcPng.data);
    const result = sanitizeRasterBuffer({ data: src, width: 40, height: 24 }, [
      { id: 'frac', x: 8.2, y: 6.3, width: 19.4, height: 11.4, mode: 'mask', color: '#000000' },
    ]);
    expect(result.appliedMasks[0]).toEqual({ x: 8, y: 6, width: 20, height: 12 });
    expect(result.verification.passed).toBe(true);
    expect(result.verification.totalLeakedPixels).toBe(0);
  });

  it('refuses to mark blur/pixelate as secure sanitization unless explicitly upgraded to opaque mask', () => {
    const srcPng = buildSensitivePng(40, 24);
    const src = new Uint8ClampedArray(srcPng.data);
    const blurMasks: SanitizationMask[] = [
      { id: 'blur-only', x: 8, y: 6, width: 20, height: 12, mode: 'blur' },
    ];

    const insecure = sanitizeRasterBuffer({ data: src, width: 40, height: 24 }, blurMasks);
    expect(insecure.verification.passed).toBe(false);
    expect(insecure.warnings.some((w) => w.code === 'INSECURE_VISUAL_REDACTION')).toBe(true);
    expect(insecure.warnings.some((w) => w.code === 'NO_OPAQUE_MASKS')).toBe(true);

    const upgraded = sanitizeRasterBuffer({ data: src, width: 40, height: 24 }, blurMasks, {
      upgradeVisualEffectsToMask: true,
      zeroRgb: true,
    });
    expect(upgraded.verification.passed).toBe(true);
    expect(upgraded.verification.totalLeakedPixels).toBe(0);
  });

  it('catches a single leaked pixel or semi-transparent mask in verifySanitizedPixels', () => {
    const srcPng = buildSensitivePng(40, 24);
    const original = new Uint8ClampedArray(srcPng.data);
    const masks: SanitizationMask[] = [
      { id: 'm1', x: 8, y: 6, width: 20, height: 12, mode: 'mask', color: '#000000' },
    ];
    const sanitized = new Uint8ClampedArray(
      sanitizeRasterBuffer({ data: original, width: 40, height: 24 }, masks).buffer.data,
    );

    // Inject 1 leaked original pixel
    const leakIdx = (10 * 40 + 12) * 4;
    sanitized[leakIdx] = original[leakIdx] ?? 0;
    sanitized[leakIdx + 1] = original[leakIdx + 1] ?? 0;
    sanitized[leakIdx + 2] = original[leakIdx + 2] ?? 0;
    sanitized[leakIdx + 3] = 255;

    const leakedReport = verifySanitizedPixels(original, sanitized, masks, 40, 24);
    expect(leakedReport.passed).toBe(false);
    expect(leakedReport.totalLeakedPixels).toBe(1);

    // Fix RGB back to fill, break alpha opacity
    sanitized[leakIdx] = 0;
    sanitized[leakIdx + 1] = 0;
    sanitized[leakIdx + 2] = 0;
    sanitized[leakIdx + 3] = 254;
    const alphaReport = verifySanitizedPixels(original, sanitized, masks, 40, 24);
    expect(alphaReport.passed).toBe(false);
    expect(alphaReport.regions[0]?.nonOpaquePixels).toBe(1);
  });

  it('never mutates the caller source buffer', () => {
    const srcPng = buildSensitivePng(40, 24);
    const src = new Uint8ClampedArray(srcPng.data);
    const snapshot = new Uint8ClampedArray(src);
    sanitizeRasterBuffer({ data: src, width: 40, height: 24 }, [
      { id: 'm1', x: 8, y: 6, width: 20, height: 12, mode: 'mask', color: '#000000' },
    ]);
    expect(src).toEqual(snapshot);
  });
});
