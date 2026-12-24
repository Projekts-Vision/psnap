import { describe, expect, it } from 'vitest';
import {
  clampRectToViewport,
  constrainAspectRatio,
  formatDimensions,
  normalizeRect,
  nudgeRect,
  resizeRectByHandle,
  snapCoordinate,
  snapRectMove,
} from '@/capture/selection/geometry';

describe('selection geometry', () => {
  const bounds = { width: 1000, height: 800 };

  it('normalizes inverted drags and clamps rects to viewport bounds', () => {
    expect(normalizeRect(300, 200, 100, 50)).toEqual({ x: 100, y: 50, width: 200, height: 150 });
    expect(clampRectToViewport({ x: -20, y: 750, width: 200, height: 200 }, bounds)).toEqual({
      x: 0,
      y: 600,
      width: 200,
      height: 200,
    });
  });

  it('constrains aspect ratio locks accurately', () => {
    const sq = constrainAspectRatio(100, 100, 250, 180, '1:1');
    expect(sq.width).toBeCloseTo(sq.height, 4);

    const wide = constrainAspectRatio(0, 0, 160, 160, '16:9');
    expect(wide.width / wide.height).toBeCloseTo(16 / 9, 4);
  });

  it('resizes across corner and edge handles respecting minSize and bounds', () => {
    const start = { x: 100, y: 100, width: 200, height: 150 };
    expect(resizeRectByHandle(start, 'se', 50, 25, 'free', bounds)).toEqual({
      x: 100,
      y: 100,
      width: 250,
      height: 175,
    });
    expect(resizeRectByHandle(start, 'nw', -150, -150, 'free', bounds)).toEqual({
      x: 0,
      y: 0,
      width: 300,
      height: 250,
    });
    // Collapse past minSize clamps to minSize=8
    expect(resizeRectByHandle(start, 'w', 400, 0, 'free', bounds).width).toBe(8);

    const lockedEdge = resizeRectByHandle(start, 'n', 0, -50, '1:1', bounds);
    expect(lockedEdge.width).toBeCloseTo(lockedEdge.height, 4);
  });

  it('nudges with integer rounding and snaps coordinates/edges within threshold', () => {
    expect(nudgeRect({ x: 10.2, y: 20.8, width: 100, height: 50 }, -1, 10, bounds)).toEqual({
      x: 9,
      y: 31,
      width: 100,
      height: 50,
    });

    expect(snapCoordinate(98, [0, 100, 200], 5)).toEqual({ value: 100, snapped: true, guide: 100 });
    expect(snapCoordinate(90, [0, 100, 200], 5)).toEqual({ value: 90, snapped: false });

    const snapped = snapRectMove(
      { x: 196, y: 48, width: 100, height: 50 },
      { vertical: [200, 500], horizontal: [50] },
      6,
    );
    expect(snapped.rect.x).toBe(200);
    expect(snapped.rect.y).toBe(50);
    expect(snapped.guideX).toBe(200);
    expect(snapped.guideY).toBe(50);
  });

  it('formats CSS and DPR-scaled output pixel dimensions', () => {
    expect(formatDimensions({ x: 0, y: 0, width: 390, height: 844 }, 2)).toEqual({
      css: '390 × 844',
      px: '780 × 1688px',
    });
  });
});
