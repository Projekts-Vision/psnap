import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_MAX_CANVAS_SIDE,
  ObjectUrlRegistry,
  checkCanvasSafety,
  clampRect,
  computeTileGrid,
  cropRgba,
  disposeBitmap,
  estimateRgbaBytes,
  fillRegionRgba,
  getPixelRgba,
  hasTransparency,
  isRegionOpaque,
  resizeRgbaBilinear,
  stitchTiles,
} from '@/processing/raster';

describe('MemoryGuard & ObjectUrlRegistry', () => {
  it('calculates exact RGBA bytes (4K ~31.6 MiB per buffer) and enforces finite inputs', () => {
    expect(estimateRgbaBytes(3840, 2160, 1)).toBe(3840 * 2160 * 4);
    expect(estimateRgbaBytes(3840, 2160, 2)).toBe(3840 * 2160 * 4 * 2);
    expect(() => estimateRgbaBytes(Number.NaN, 100)).toThrow(RangeError);
    expect(() => estimateRgbaBytes(100, Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });

  it('flags oversized sides, areas, and memory budgets and recommends bounded tile sizes', () => {
    const ok = checkCanvasSafety(1920, 1080, 2);
    expect(ok.safe).toBe(true);
    expect(ok.requiresTiling).toBe(false);

    const tooTall = checkCanvasSafety(1440, DEFAULT_MAX_CANVAS_SIDE + 200, 2);
    expect(tooTall.safe).toBe(false);
    expect(tooTall.exceedsSide).toBe(true);
    expect(tooTall.requiresTiling).toBe(true);
    expect(tooTall.recommendedTileSize).toBeLessThanOrEqual(2048);

    const tooHeavy = checkCanvasSafety(4000, 4000, 4, { maxMemoryBytes: 64 * 1024 * 1024 });
    expect(tooHeavy.exceedsMemory).toBe(true);
    expect(tooHeavy.requiresTiling).toBe(true);
  });

  it('computes non-overlapping tile grids covering exact total dimensions', () => {
    const tiles = computeTileGrid(5000, 3000, 2048, 2048);
    expect(tiles).toHaveLength(6); // 3 cols x 2 rows
    const coveredArea = tiles.reduce((sum, t) => sum + t.width * t.height, 0);
    expect(coveredArea).toBe(5000 * 3000);
    expect(computeTileGrid(0, 100)).toEqual([]);
  });

  it('guarantees URL.revokeObjectURL cleanup on revoke, revokeAll, and throwing withObjectUrl', async () => {
    let seq = 0;
    const revoked: string[] = [];
    const urlApi = {
      createObjectURL: vi.fn(() => `blob:test/${++seq}`),
      revokeObjectURL: vi.fn((u: string) => {
        revoked.push(u);
      }),
    };

    const registry = new ObjectUrlRegistry(urlApi);
    const u1 = registry.create(new Blob(['a']));
    const u2 = registry.create(new Blob(['b']));
    expect(registry.size).toBe(2);
    expect(registry.has(u1)).toBe(true);

    expect(registry.revoke(u1)).toBe(true);
    expect(registry.revoke(u1)).toBe(false);
    expect(revoked).toEqual([u1]);

    expect(registry.revokeAll()).toBe(1);
    expect(registry.size).toBe(0);
    expect(revoked).toEqual([u1, u2]);

    await expect(
      registry.withObjectUrl(new Blob(['boom']), async () => {
        throw new Error('decode failed');
      }),
    ).rejects.toThrow('decode failed');
    expect(registry.size).toBe(0);
    expect(revoked).toHaveLength(3);
  });
});

describe('ImageOps', () => {
  it('clamps, crops, fills, stitches, and checks transparency accurately', () => {
    expect(clampRect({ x: -5, y: 2, width: 20, height: 10 }, 10, 8)).toEqual({
      x: 0,
      y: 2,
      width: 10,
      height: 6,
    });

    const src = new Uint8ClampedArray(4 * 4 * 4);
    fillRegionRgba(src, 4, 4, { x: 0, y: 0, width: 4, height: 4 }, [10, 20, 30, 255]);
    fillRegionRgba(src, 4, 4, { x: 2, y: 2, width: 2, height: 2 }, [200, 100, 50, 128]);

    expect(hasTransparency(src)).toBe(true);
    expect(isRegionOpaque(src, 4, 4, { x: 0, y: 0, width: 2, height: 2 })).toBe(true);
    expect(isRegionOpaque(src, 4, 4, { x: 2, y: 2, width: 2, height: 2 })).toBe(false);

    const cropped = cropRgba(
      { data: src, width: 4, height: 4 },
      { x: 2, y: 2, width: 2, height: 2 },
    );
    expect(cropped.width).toBe(2);
    expect(cropped.height).toBe(2);
    expect(getPixelRgba(cropped.data, 2, 0, 0)).toEqual([200, 100, 50, 128]);

    const stitched = stitchTiles(
      4,
      2,
      [
        { buffer: cropped, x: 0, y: 0 },
        { buffer: cropped, x: 2, y: 0 },
      ],
      [0, 0, 0, 255],
    );
    expect(getPixelRgba(stitched.data, 4, 3, 1)).toEqual([200, 100, 50, 128]);
  });

  it('downscales RGBA buffers cleanly with step-down halving and disposes bitmaps safely', () => {
    const src = new Uint8ClampedArray(16 * 16 * 4);
    fillRegionRgba(src, 16, 16, { x: 0, y: 0, width: 16, height: 16 }, [120, 140, 160, 255]);
    const resized = resizeRgbaBilinear({ data: src, width: 16, height: 16 }, 3, 3);
    expect(resized.width).toBe(3);
    expect(resized.height).toBe(3);
    expect(getPixelRgba(resized.data, 3, 1, 1)).toEqual([120, 140, 160, 255]);

    const close = vi.fn();
    disposeBitmap({ close });
    expect(close).toHaveBeenCalledTimes(1);
    disposeBitmap(null);
  });
});
