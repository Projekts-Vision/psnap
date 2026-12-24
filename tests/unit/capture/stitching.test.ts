import { describe, expect, it, vi } from 'vitest';
import {
  assembleTiles,
  blitRgba,
  cropFrame,
  DEFAULT_MAX_CANVAS_SIDE,
  estimateRgbaBytes,
  planStitch,
  planViewportCrop,
  type RgbaBuffer,
} from '@/capture/stitching';
import { trimStitchPlanToTiles } from '@/capture/strategies/captureHelpers';

function fillSolid(
  width: number,
  height: number,
  colorAt: (x: number, y: number) => [number, number, number, number],
): RgbaBuffer {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = colorAt(x, y);
      const i = (y * width + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = a;
    }
  }
  return { width, height, data };
}

describe('StitchPlanner & TileAssembler', () => {
  it('computes RGBA buffer byte estimates accurately', () => {
    expect(estimateRgbaBytes(1920, 1080, 1)).toBe(1920 * 1080 * 4);
    expect(estimateRgbaBytes(3840, 2160, 2)).toBe(3840 * 2160 * 4 * 2);
  });

  it('produces gap-free, duplicate-free vertical stitch plan with sticky suppression', () => {
    const plan = planStitch({
      contentSize: { width: 1000, height: 2500 },
      viewportSize: { width: 1000, height: 800 },
      devicePixelRatio: 1.5,
      stickyHeaderHeightCssPx: 60,
    });

    expect(plan.totalRasterSize).toEqual({ width: 1500, height: 3750 });
    expect(plan.tiles[0]?.isOriginTile).toBe(true);
    expect(plan.tiles[0]?.suppressFixedElements).toBe(false);
    expect(plan.tiles.slice(1).every((t) => t.suppressFixedElements)).toBe(true);

    // Adjacent rows must share exact integer boundary with zero gap or overlap.
    let expectedY = 0;
    for (const tile of plan.tiles) {
      expect(tile.destRect.y).toBe(expectedY);
      expectedY += tile.destRect.height;
    }
    expect(expectedY).toBe(plan.totalRasterSize.height);
  });

  it('segments pages exceeding 16384px max canvas side into safe chunks', () => {
    const plan = planStitch({
      contentSize: { width: 1200, height: 20_000 },
      viewportSize: { width: 1200, height: 900 },
      devicePixelRatio: 1,
    });

    expect(plan.segmented).toBe(true);
    expect(plan.chunks.length).toBeGreaterThanOrEqual(2);
    expect(plan.chunks.every((c) => c.rasterRect.height <= DEFAULT_MAX_CANVAS_SIDE)).toBe(true);
    expect(plan.warnings.some((w) => w.code === 'SEGMENTED_CANVAS_LIMIT')).toBe(true);
  });

  it('enforces maxTiles cap and warns when horizontal overflow is clamped', () => {
    const capped = planStitch({
      contentSize: { width: 800, height: 10_000 },
      viewportSize: { width: 800, height: 500 },
      devicePixelRatio: 1,
      maxTiles: 4,
    });
    expect(capped.capped).toBe(true);
    expect(capped.tiles.length).toBeLessThanOrEqual(4);
    expect(capped.warnings.some((w) => w.code === 'TILE_CAP_REACHED')).toBe(true);

    const clamped = planStitch({
      contentSize: { width: 2000, height: 600 },
      viewportSize: { width: 800, height: 600 },
      devicePixelRatio: 1,
      captureHorizontalOverflow: false,
    });
    expect(clamped.totalRasterSize.width).toBe(800);
    expect(clamped.warnings.some((w) => w.code === 'HORIZONTAL_OVERFLOW_CLAMPED')).toBe(true);
  });

  it('clamps invalid zero dimensions gracefully with warning', () => {
    const plan = planStitch({
      contentSize: { width: 0, height: -10 },
      viewportSize: { width: 800, height: 600 },
      devicePixelRatio: 1,
    });
    expect(plan.totalRasterSize).toEqual({ width: 1, height: 1 });
    expect(plan.warnings.some((w) => w.code === 'ZERO_DIMENSION_CLAMPED')).toBe(true);
  });

  it('crops viewport regions with DPR scaling and detects clipping', () => {
    const inside = planViewportCrop(
      { x: 100.2, y: 50.6, width: 200, height: 150 },
      { width: 1000, height: 800 },
      2,
    );
    expect(inside.clipped).toBe(false);
    expect(inside.sourceRect.x).toBe(200);
    expect(inside.sourceRect.y).toBe(101);
    expect(inside.outputSize.width).toBe(400);
    expect(inside.outputSize.height).toBe(300);

    const clipped = planViewportCrop(
      { x: -10, y: 700, width: 200, height: 200 },
      { width: 1000, height: 800 },
      1,
    );
    expect(clipped.clipped).toBe(true);
    expect(clipped.sourceRect.x).toBe(0);
    expect(clipped.sourceRect.height).toBe(100);
  });

  it('losslessly stitches RGBA tiles across exact pixel rows with zero missing/duplicate rows', async () => {
    const width = 4;
    const totalH = 12;
    const viewportH = 5;

    // Ground truth image where row y encodes exact R=y, G=x, B=128, A=255
    const truth = fillSolid(width, totalH, (x, y) => [y, x, 128, 255]);

    const plan = planStitch({
      contentSize: { width, height: totalH },
      viewportSize: { width, height: viewportH },
      devicePixelRatio: 1,
    });

    const captured = plan.tiles.map((tile) => {
      const tileBuf = {
        width,
        height: viewportH,
        data: new Uint8ClampedArray(width * viewportH * 4),
      };
      blitRgba(
        truth,
        tileBuf,
        { x: tile.scrollX, y: tile.scrollY, width, height: viewportH },
        { x: 0, y: 0, width, height: viewportH },
      );
      return {
        tileIndex: tile.index,
        frame: { kind: 'rgba' as const, buffer: tileBuf, width, height: viewportH },
      };
    });

    const result = await assembleTiles(plan, captured, { outputFormat: 'rgba' });
    expect(result.chunks).toHaveLength(1);
    expect(result.totalWidth).toBe(width);
    expect(result.totalHeight).toBe(totalH);
    expect(Array.from(result.chunks[0]!.rgba!.data)).toEqual(Array.from(truth.data));
  });

  it('crops a single RGBA frame accurately with cropFrame()', async () => {
    const src = fillSolid(10, 10, (x, y) => [x * 10, y * 10, 42, 255]);
    const cropped = await cropFrame(
      { kind: 'rgba', buffer: src, width: 10, height: 10 },
      { x: 2, y: 3, width: 3, height: 2 },
      { outputFormat: 'rgba' },
    );
    expect(cropped.width).toBe(3);
    expect(cropped.height).toBe(2);
    expect(Array.from(cropped.rgba!.data.slice(0, 4))).toEqual([20, 30, 42, 255]);
  });

  it('closes ImageBitmaps even when canvas convertToBlob fails', async () => {
    const closeSpy = vi.fn();
    const plan = planStitch({
      contentSize: { width: 10, height: 10 },
      viewportSize: { width: 10, height: 10 },
      devicePixelRatio: 1,
    });

    await expect(
      assembleTiles(
        plan,
        [
          {
            tileIndex: 0,
            frame: {
              kind: 'bitmap',
              bitmap: { width: 10, height: 10, close: closeSpy } as unknown as ImageBitmap,
              width: 10,
              height: 10,
            },
          },
        ],
        {
          outputFormat: 'png',
          closeBitmapsAfterDraw: true,
          canvasFactory: () => ({
            width: 10,
            height: 10,
            getContext: () => ({
              clearRect: vi.fn(),
              drawImage: vi.fn(),
              getImageData: vi.fn(),
              putImageData: vi.fn(),
            }),
            convertToBlob: vi.fn(async () => {
              throw new Error('encode failure');
            }),
          }),
        },
      ),
    ).rejects.toThrow('encode failure');

    expect(closeSpy).toHaveBeenCalledTimes(1);
  });

  it('trims stitch plan bounds when virtualized scroll stalls early', () => {
    const plan = planStitch({
      contentSize: { width: 400, height: 2400 },
      viewportSize: { width: 400, height: 600 },
      devicePixelRatio: 1,
    });
    expect(plan.tiles.length).toBeGreaterThan(2);

    const frame = fillSolid(400, 600, () => [10, 20, 30, 255]);
    const trimmed = trimStitchPlanToTiles(plan, [
      { tileIndex: 0, frame: { kind: 'rgba', buffer: frame, width: 400, height: 600 } },
    ]);
    expect(trimmed.tiles).toHaveLength(1);
    expect(trimmed.totalRasterSize.height).toBe(600);
    expect(trimmed.chunks.every((c) => c.rasterRect.height <= 600)).toBe(true);
  });
});
