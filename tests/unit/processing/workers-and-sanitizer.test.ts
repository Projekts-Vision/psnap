// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RedactionLayer } from '@/domain/documents';
import {
  createImageDataSafe,
  cropImageData,
  fillRegionRgba,
  getPixelRgba,
  resizeImageData,
  stitchTileRgba,
  type CanvasFactory,
} from '@/processing/raster';
import {
  masksFromRedactionLayers,
  parseOpaqueColor,
  sanitizeAndEncode,
  sanitizeRasterBuffer,
  verifySanitizedPixels,
} from '@/processing/redaction';
import { computePixelDiff, runExportWorker, runPixelDiff } from '@/processing/workers';
import { generateThumbnailFromImageData } from '@/processing/thumbnails';

function makeSolidBuffer(w: number, h: number, r: number, g: number, b: number, a = 255) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = a;
  }
  return data;
}

function makeFakeCanvasFactory(byteSize = 64): CanvasFactory {
  return (w, h) => {
    const store = new Uint8ClampedArray(w * h * 4);
    const canvas = {
      width: w,
      height: h,
      getContext: () => ({
        imageSmoothingEnabled: true,
        imageSmoothingQuality: 'high',
        putImageData: (img: ImageData, dx: number, dy: number) => {
          stitchTileRgba({ data: store, width: w, height: h }, img, dx, dy);
        },
        getImageData: (sx: number, sy: number, sw: number, sh: number) => {
          const out = new Uint8ClampedArray(sw * sh * 4);
          for (let y = 0; y < sh; y += 1) {
            for (let x = 0; x < sw; x += 1) {
              const si = ((sy + y) * w + (sx + x)) * 4;
              const di = (y * sw + x) * 4;
              out[di] = store[si] ?? 0;
              out[di + 1] = store[si + 1] ?? 0;
              out[di + 2] = store[si + 2] ?? 0;
              out[di + 3] = store[si + 3] ?? 255;
            }
          }
          return createImageDataSafe(out, sw, sh);
        },
        drawImage: vi.fn(),
        fillStyle: '#000',
        fillRect: vi.fn(),
      }),
      convertToBlob: vi.fn(async (opts?: { type?: string }) => {
        return new Blob([new Uint8Array(byteSize)], { type: opts?.type ?? 'image/png' });
      }),
    };
    return canvas as unknown as HTMLCanvasElement;
  };
}

describe('RasterSanitizer, ImageOps, ThumbnailGenerator, and workers', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('parses opaque colors, masks from RedactionLayer, sanitizes, encodes, and proves zero leakage', async () => {
    expect(parseOpaqueColor('#B9A6FF')).toEqual([185, 166, 255, 255]);
    expect(parseOpaqueColor('#f0a')).toEqual([255, 0, 170, 255]);
    expect(parseOpaqueColor('rgba(10, 20, 30, 0.2)')).toEqual([10, 20, 30, 255]);
    expect(parseOpaqueColor('invalid', [1, 2, 3, 255])).toEqual([1, 2, 3, 255]);

    const layer: RedactionLayer = {
      id: 'mask_1',
      name: 'Card',
      type: 'redaction',
      mode: 'mask',
      color: '#050507',
      visible: true,
      locked: false,
      opacity: 1,
      transform: { x: 4, y: 4, width: 12, height: 8, rotation: 0, scaleX: 1, scaleY: 1 },
    };
    const masks = masksFromRedactionLayers([layer]);
    expect(masks[0]).toMatchObject({ x: 4, y: 4, width: 12, height: 8, mode: 'mask' });

    // Create source image with high-variance sensitive pattern inside masked rect
    const orig = makeSolidBuffer(32, 24, 240, 240, 248, 255);
    for (let y = 4; y < 12; y += 1) {
      for (let x = 4; x < 16; x += 1) {
        const i = (y * 32 + x) * 4;
        orig[i] = (x * 19 + y * 31) % 255;
        orig[i + 1] = (x * 7 + y * 43) % 255;
        orig[i + 2] = (x * 53 + y * 11) % 255;
      }
    }

    const imgData = createImageDataSafe(orig, 32, 24);
    const sanitized = sanitizeRasterBuffer(imgData, masks);
    expect(sanitized.verification.passed).toBe(true);
    expect(sanitized.verification.totalLeakedPixels).toBe(0);
    expect(sanitized.metadataStripped).toBe(true);
    expect(getPixelRgba(sanitized.buffer.data, 32, 6, 6)).toEqual([5, 5, 7, 255]);
    // Unmasked pixel untouched
    expect(getPixelRgba(sanitized.buffer.data, 32, 0, 0)).toEqual([240, 240, 248, 255]);

    // Original buffer untouched -> verifying against itself MUST FAIL
    const selfVerify = verifySanitizedPixels(orig, orig, masks, 32, 24);
    expect(selfVerify.passed).toBe(false);
    expect(selfVerify.totalLeakedPixels).toBeGreaterThan(0);

    // Visual-only blur mode warns & fails verification unless upgraded
    const blurMasks = [{ x: 4, y: 4, width: 8, height: 8, mode: 'blur' as const }];
    const blurRes = sanitizeRasterBuffer(imgData, blurMasks);
    expect(blurRes.warnings.some((w) => w.code === 'INSECURE_VISUAL_REDACTION')).toBe(true);
    expect(blurRes.verification.passed).toBe(false);

    const upgraded = sanitizeRasterBuffer(imgData, blurMasks, {
      upgradeVisualEffectsToMask: true,
      zeroRgb: true,
    });
    expect(upgraded.verification.passed).toBe(true);
    expect(getPixelRgba(upgraded.buffer.data, 32, 6, 6)).toEqual([0, 0, 0, 255]);

    // Full sanitizeAndEncode generates sanitized image + thumbnail
    const bundle = await sanitizeAndEncode(imgData, masks, {
      format: 'png',
      generateThumbnail: true,
      canvasFactory: makeFakeCanvasFactory(96),
    });
    expect(bundle.sanitized.verification.passed).toBe(true);
    expect(bundle.encoded.mimeType).toBe('image/png');
    expect(bundle.thumbnail).not.toBeNull();
  });

  it('exercises pixelDiff & runPixelDiff main-thread fallback and abort handling', async () => {
    const a = makeSolidBuffer(16, 16, 10, 20, 30, 255);
    const b = makeSolidBuffer(16, 16, 10, 20, 30, 255);
    fillRegionRgba(b, 16, 16, { x: 4, y: 5, width: 3, height: 4 }, [255, 0, 128, 255]);

    const exact = computePixelDiff(
      { a, widthA: 16, heightA: 16, b, widthB: 16, heightB: 16 },
      { exact: true, generateHeatmap: true },
    );
    expect(exact.diffPixels).toBe(12);
    expect(exact.boundingBox).toEqual({ x: 4, y: 5, width: 3, height: 4 });
    expect(exact.heatmapRgba).not.toBeNull();

    const mismatch = await runPixelDiff(
      { a, widthA: 16, heightA: 16, b: makeSolidBuffer(8, 8, 0, 0, 0), widthB: 8, heightB: 8 },
      { forceMainThread: true },
    );
    expect(mismatch.dimensionMismatch).toBe(true);

    const ac = new AbortController();
    ac.abort();
    await expect(
      runPixelDiff(
        { a, widthA: 16, heightA: 16, b, widthB: 16, heightB: 16 },
        { signal: ac.signal },
      ),
    ).rejects.toThrow(/aborted/i);
  });

  it('exercises runExportWorker main-thread fallback, cancellation, and oversized rejection', async () => {
    vi.stubGlobal(
      'ImageData',
      class FakeImageData {
        constructor(
          public data: Uint8ClampedArray,
          public width: number,
          public height: number,
        ) {}
      },
    );
    vi.stubGlobal(
      'OffscreenCanvas',
      class FakeOffscreen {
        constructor(
          public width: number,
          public height: number,
        ) {}
        getContext() {
          return { putImageData: vi.fn(), drawImage: vi.fn(), fillRect: vi.fn() };
        }
        async convertToBlob(opts?: { type?: string }) {
          return new Blob([new Uint8Array(64)], { type: opts?.type ?? 'image/png' });
        }
      },
    );

    const progress: string[] = [];
    const tileBytes = makeSolidBuffer(4, 4, 185, 166, 255, 255);
    const done = await runExportWorker(
      {
        width: 4,
        height: 4,
        format: 'png',
        filename: 'worker-out',
        tiles: [{ x: 0, y: 0, width: 4, height: 4, rgba: tileBytes.buffer }],
      },
      { forceMainThread: true, onProgress: (p) => progress.push(p.stage) },
    );
    expect(done.type).toBe('done');
    expect(done.filename).toBe('worker-out.png');
    expect(progress).toContain('stitching');
    expect(progress).toContain('encoding');

    await expect(
      runExportWorker(
        { width: 20_000, height: 1000, format: 'png', tiles: [] },
        { forceMainThread: true },
      ),
    ).rejects.toThrow(/exceeds safe OffscreenCanvas bounds/i);

    const ac = new AbortController();
    ac.abort();
    await expect(
      runExportWorker({ width: 4, height: 4, format: 'png', tiles: [] }, { signal: ac.signal }),
    ).rejects.toThrow(/cancelled/i);
  });

  it('exercises cropImageData, resizeImageData fallback, and generateThumbnailFromImageData', async () => {
    const src = createImageDataSafe(makeSolidBuffer(20, 12, 90, 120, 150, 255), 20, 12);
    const cropped = cropImageData(src, { x: 2, y: 2, width: 10, height: 6 });
    expect(cropped.width).toBe(10);
    expect(cropped.height).toBe(6);

    expect(() => cropImageData(src, { x: 50, y: 50, width: 5, height: 5 })).toThrow(RangeError);

    const resized = resizeImageData(src, 8, 5, makeFakeCanvasFactory(32));
    expect(resized.width).toBe(8);
    expect(resized.height).toBe(5);

    const thumb = await generateThumbnailFromImageData(src, {
      maxLongEdge: 16,
      canvasFactory: makeFakeCanvasFactory(24),
    });
    expect(thumb.width).toBe(16);
    expect(thumb.height).toBe(10);
  });
});
