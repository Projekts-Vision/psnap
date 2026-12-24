import { describe, expect, it } from 'vitest';
import {
  computeAlignedPlacement,
  composeComparisonDocument,
  detectDimensionMismatch,
} from '@/features/comparisons/ComparisonEngine';

describe('Before & After — ComparisonEngine', () => {
  it('detects exact matching dimensions and flags mismatches with aspect warning', () => {
    const match = detectDimensionMismatch({ width: 960, height: 600 }, { width: 960, height: 600 });
    expect(match.mismatch).toBe(false);
    expect(match.aspectMismatch).toBe(false);
    expect(match.message).toBeNull();

    const mismatch = detectDimensionMismatch(
      { width: 960, height: 600 },
      { width: 1200, height: 600 },
    );
    expect(mismatch.mismatch).toBe(true);
    expect(mismatch.widthDelta).toBe(240);
    expect(mismatch.heightDelta).toBe(0);
    expect(mismatch.aspectMismatch).toBe(true);
    expect(mismatch.message).toContain('+240px wide');
    expect(mismatch.message).toContain('Aspect ratio differs');
  });

  it('computes deterministic top-left, center, and scale-to-fit placements', () => {
    const topLeft = computeAlignedPlacement(
      { width: 400, height: 300 },
      { width: 800, height: 600 },
      'top-left',
    );
    expect(topLeft.beforeRect).toEqual({ x: 0, y: 0, width: 400, height: 300 });
    expect(topLeft.canvasSize).toEqual({ width: 800, height: 600 });

    const center = computeAlignedPlacement(
      { width: 400, height: 300 },
      { width: 800, height: 600 },
      'center',
    );
    expect(center.beforeRect).toEqual({ x: 200, y: 150, width: 400, height: 300 });

    const fit = computeAlignedPlacement(
      { width: 400, height: 200 },
      { width: 800, height: 600 },
      'scale-to-fit',
    );
    expect(fit.beforeRect.width).toBe(800);
    expect(fit.beforeRect.height).toBe(400);
    expect(fit.beforeRect.y).toBe(100);
  });

  it('composes editable StudioDocuments for side-by-side, split-vertical, split-horizontal, opacity-overlay, and pixel-diff', () => {
    const before = { label: 'Before', assetId: 'asset-a', width: 800, height: 500 };
    const after = { label: 'After', assetId: 'asset-b', width: 800, height: 500 };

    const sbs = composeComparisonDocument({
      mode: 'side-by-side',
      alignment: 'center',
      before,
      after,
    });
    expect(sbs.layers.filter((l) => l.type === 'image')).toHaveLength(2);
    expect(sbs.layers.filter((l) => l.type === 'text')).toHaveLength(2);
    expect(sbs.canvas.width).toBeGreaterThan(1600);

    const splitV = composeComparisonDocument({
      mode: 'split-vertical',
      alignment: 'top-left',
      before,
      after,
      splitPercent: 40,
    });
    expect(splitV.layers.some((l) => l.type === 'shape' && l.name === 'Split Divider')).toBe(true);

    const splitH = composeComparisonDocument({
      mode: 'split-horizontal',
      alignment: 'top-left',
      before,
      after,
      splitPercent: 60,
    });
    expect(splitH.layers.some((l) => l.type === 'shape' && l.name === 'Split Divider')).toBe(true);

    const overlay = composeComparisonDocument({
      mode: 'opacity-overlay',
      alignment: 'top-left',
      before,
      after,
      overlayOpacity: 0.35,
    });
    const topImg = overlay.layers.filter((l) => l.type === 'image')[1];
    expect(topImg?.opacity).toBeCloseTo(0.35, 3);

    const diffDoc = composeComparisonDocument({
      mode: 'pixel-diff',
      alignment: 'top-left',
      before,
      after,
      heatmapAssetId: 'asset-diff',
      diffSummary: { diffPixels: 16086, diffPercent: 2.79, exactMatch: false },
    });
    expect(diffDoc.layers.some((l) => l.type === 'image' && l.assetId === 'asset-diff')).toBe(true);
    expect(diffDoc.layers.some((l) => l.type === 'text' && l.text.includes('16,086'))).toBe(true);
  });
});
