import { describe, expect, it } from 'vitest';
import { computePixelDiff } from '@/processing/workers/pixelDiff';

function makeRgba(
  width: number,
  height: number,
  fill: [number, number, number, number],
): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    const o = i * 4;
    data[o] = fill[0];
    data[o + 1] = fill[1];
    data[o + 2] = fill[2];
    data[o + 3] = fill[3];
  }
  return data;
}

function setPixel(
  data: Uint8ClampedArray,
  width: number,
  x: number,
  y: number,
  rgba: [number, number, number, number],
): void {
  const o = (y * width + x) * 4;
  data[o] = rgba[0];
  data[o + 1] = rgba[1];
  data[o + 2] = rgba[2];
  data[o + 3] = rgba[3];
}

describe('Before & After — computePixelDiff', () => {
  it('reports exact match for identical buffers', () => {
    const a = makeRgba(8, 6, [12, 12, 17, 255]);
    const b = new Uint8ClampedArray(a);
    const res = computePixelDiff(
      { a, widthA: 8, heightA: 6, b, widthB: 8, heightB: 6 },
      { exact: true },
    );
    expect(res.exactMatch).toBe(true);
    expect(res.dimensionMismatch).toBe(false);
    expect(res.diffPixels).toBe(0);
    expect(res.boundingBox).toBeNull();
    expect(res.maxDelta).toBe(0);
    expect(res.heatmapRgba).toHaveLength(8 * 6 * 4);
  });

  it('computes exact diff pixel count and mismatch bounding box', () => {
    const a = makeRgba(10, 10, [20, 20, 20, 255]);
    const b = new Uint8ClampedArray(a);
    // Flip a 3x2 rectangle at (2, 4)..(4, 5)
    for (let y = 4; y <= 5; y += 1) {
      for (let x = 2; x <= 4; x += 1) {
        setPixel(b, 10, x, y, [240, 60, 80, 255]);
      }
    }

    const res = computePixelDiff(
      { a, widthA: 10, heightA: 10, b, widthB: 10, heightB: 10 },
      { exact: true },
    );
    expect(res.exactMatch).toBe(false);
    expect(res.diffPixels).toBe(6);
    expect(res.diffPercent).toBeCloseTo(6, 5);
    expect(res.boundingBox).toEqual({ x: 2, y: 4, width: 3, height: 2 });
    expect(res.maxDelta).toBe(220);
  });

  it('flags dimension mismatch and counts uncovered area as diffs', () => {
    const a = makeRgba(4, 4, [100, 100, 100, 255]);
    const b = makeRgba(6, 4, [100, 100, 100, 255]);
    const res = computePixelDiff(
      { a, widthA: 4, heightA: 4, b, widthB: 6, heightB: 4 },
      { exact: true },
    );
    expect(res.dimensionMismatch).toBe(true);
    expect(res.exactMatch).toBe(false);
    expect(res.width).toBe(6);
    expect(res.height).toBe(4);
    expect(res.diffPixels).toBe(8);
    expect(res.boundingBox).toEqual({ x: 4, y: 0, width: 2, height: 4 });
  });

  it('supports perceptual thresholding to ignore subtle 1-step jitter', () => {
    const a = makeRgba(4, 4, [100, 100, 100, 255]);
    const b = new Uint8ClampedArray(a);
    setPixel(b, 4, 1, 1, [102, 100, 100, 255]);
    const strict = computePixelDiff(
      { a, widthA: 4, heightA: 4, b, widthB: 4, heightB: 4 },
      { exact: true },
    );
    const perceptual = computePixelDiff(
      { a, widthA: 4, heightA: 4, b, widthB: 4, heightB: 4 },
      { exact: false, threshold: 0.1 },
    );
    expect(strict.diffPixels).toBe(1);
    expect(perceptual.diffPixels).toBe(0);
  });

  it('rejects mismatched RGBA buffer lengths', () => {
    expect(() =>
      computePixelDiff({
        a: new Uint8ClampedArray(4),
        widthA: 2,
        heightA: 2,
        b: new Uint8ClampedArray(16),
        widthB: 2,
        heightB: 2,
      }),
    ).toThrow(RangeError);
  });
});
