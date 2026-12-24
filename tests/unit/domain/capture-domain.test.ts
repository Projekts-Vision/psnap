import { describe, expect, it } from 'vitest';
import {
  assertJobStatusTransition,
  canTransitionJobStatus,
  captureRequestSchema,
  clampRect,
  computeCanvasSegments,
  computeStitchTiles,
  cssToRaster,
  estimateRgbaBytes,
  fitDimensions,
  formatBytes,
  isActiveJobStatus,
  isMemoryWithinBudget,
  isTerminalJobStatus,
  MAX_CANVAS_DIMENSION,
  normalizeRect,
  rasterToCss,
  rectIntersection,
  scaleDimensionsToRaster,
  scaleRectToRaster,
  snapRect,
  snapValue,
} from '@/domain/capture';
import { PSnapError } from '@/shared';

describe('domain/capture lifecycle', () => {
  it('allows valid forward and terminal transitions and rejects illegal ones', () => {
    expect(canTransitionJobStatus('idle', 'preparing')).toBe(true);
    expect(canTransitionJobStatus('preparing', 'selecting')).toBe(true);
    expect(canTransitionJobStatus('selecting', 'capturing')).toBe(true);
    expect(canTransitionJobStatus('capturing', 'processing')).toBe(true);
    expect(canTransitionJobStatus('processing', 'persisting')).toBe(true);
    expect(canTransitionJobStatus('persisting', 'completed')).toBe(true);

    expect(canTransitionJobStatus('completed', 'capturing')).toBe(false);
    expect(canTransitionJobStatus('failed', 'preparing')).toBe(false);
    expect(canTransitionJobStatus('cancelled', 'completed')).toBe(false);
    expect(canTransitionJobStatus('idle', 'completed')).toBe(false);

    expect(assertJobStatusTransition('idle', 'preparing')).toBe('preparing');
    expect(() => assertJobStatusTransition('completed', 'idle')).toThrow(PSnapError);
  });

  it('classifies active vs terminal statuses cleanly', () => {
    expect(isActiveJobStatus('capturing')).toBe(true);
    expect(isActiveJobStatus('idle')).toBe(false);
    expect(isTerminalJobStatus('completed')).toBe(true);
    expect(isTerminalJobStatus('interrupted')).toBe(true);
    expect(isTerminalJobStatus('processing')).toBe(false);
  });
});

describe('domain/capture geometry', () => {
  it('converts CSS and raster coordinates with DPR fallback for invalid values', () => {
    expect(cssToRaster(100.4, 2)).toBe(201);
    expect(rasterToCss(200, 2)).toBe(100);
    expect(cssToRaster(100, 0)).toBe(100);
    expect(cssToRaster(100, Number.NaN)).toBe(100);

    expect(scaleDimensionsToRaster({ width: 1440, height: 900 }, 2)).toEqual({
      width: 2880,
      height: 1800,
    });
    expect(scaleRectToRaster({ x: 10.2, y: 20.6, width: 100.3, height: 50.2 }, 1.5)).toEqual({
      x: 15,
      y: 30,
      width: 151,
      height: 77,
    });
  });

  it('normalizes, clamps, intersects, fits, and snaps rectangles', () => {
    expect(normalizeRect({ x: 20, y: 30 }, { x: 10, y: 15 })).toEqual({
      x: 10,
      y: 15,
      width: 10,
      height: 15,
    });
    expect(
      clampRect({ x: -5, y: 90, width: 50, height: 40 }, { x: 0, y: 0, width: 100, height: 100 }),
    ).toEqual({ x: 0, y: 90, width: 45, height: 10 });
    expect(
      rectIntersection(
        { x: 0, y: 0, width: 50, height: 50 },
        { x: 60, y: 60, width: 10, height: 10 },
      ),
    ).toBeNull();
    expect(
      rectIntersection(
        { x: 0, y: 0, width: 50, height: 50 },
        { x: 25, y: 25, width: 50, height: 50 },
      ),
    ).toEqual({ x: 25, y: 25, width: 25, height: 25 });

    expect(fitDimensions({ width: 2000, height: 1000 }, { width: 500, height: 500 })).toEqual({
      width: 500,
      height: 250,
    });
    expect(snapValue(103, [0, 100, 200], 5)).toBe(100);
    expect(snapRect({ x: 96, y: 48, width: 50, height: 50 }, [100], [50], 6)).toMatchObject({
      x: 100,
      y: 50,
    });
  });

  it('estimates RGBA bytes, checks memory budget, and formats sizes', () => {
    const fourK = estimateRgbaBytes({ width: 3840, height: 2160 }, 1);
    expect(fourK).toBe(3840 * 2160 * 4);
    expect(isMemoryWithinBudget({ width: 3840, height: 2160 }, 1, fourK)).toBe(true);
    expect(isMemoryWithinBudget({ width: 3840, height: 2160 }, 2, fourK)).toBe(false);
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(fourK)).toContain('MiB');
  });

  it('segments canvases >16384px and computes contiguous stitch tiles', () => {
    const segments = computeCanvasSegments(1200, 35_000, MAX_CANVAS_DIMENSION);
    expect(segments).toHaveLength(3);
    expect(segments.every((s) => s.rect.height <= MAX_CANVAS_DIMENSION)).toBe(true);

    const plan = computeStitchTiles({
      contentWidth: 1200,
      contentHeight: 20_000,
      viewportWidth: 1200,
      viewportHeight: 900,
      dpr: 1,
      overlapCss: 40,
    });
    expect(plan.isSegmented).toBe(true);
    expect(plan.segments.length).toBeGreaterThanOrEqual(2);

    let coveredY = 0;
    for (const tile of plan.tiles) {
      expect(tile.destRect.y).toBe(coveredY);
      coveredY += tile.destRect.height;
    }
    expect(coveredY).toBe(plan.pixelDimensions.height);
  });

  it('validates CaptureRequest Zod schema and rejects unknown modes or negative delays', () => {
    const valid = captureRequestSchema.safeParse({
      id: 'req-1',
      tabId: 1,
      mode: 'full-page',
      destination: 'studio',
      deviceScaleFactor: 2,
      delayMs: 0,
    });
    expect(valid.success).toBe(true);

    const badMode = captureRequestSchema.safeParse({
      id: 'req-2',
      tabId: 1,
      mode: 'invalid-mode',
      destination: 'studio',
    });
    expect(badMode.success).toBe(false);

    const badDelay = captureRequestSchema.safeParse({
      id: 'req-3',
      tabId: 1,
      mode: 'viewport',
      destination: 'library',
      delayMs: -500,
    });
    expect(badDelay.success).toBe(false);

    // Exercise edge geometry branches (zero dimensions, invalid formats, single-viewport stops)
    expect(fitDimensions({ width: 0, height: 100 }, { width: 200, height: 200 })).toEqual({
      width: 0,
      height: 0,
    });
    expect(formatBytes(-5)).toBe('0 B');
    const single = computeStitchTiles({
      contentWidth: 600,
      contentHeight: 400,
      viewportWidth: 800,
      viewportHeight: 600,
      dpr: 1,
    });
    expect(single.tiles).toHaveLength(1);
    expect(single.isSegmented).toBe(false);
    expect(snapRect({ x: 48, y: 100, width: 50, height: 50 }, [100], [150], 4)).toMatchObject({
      x: 50,
      y: 100,
    });
  });
});
