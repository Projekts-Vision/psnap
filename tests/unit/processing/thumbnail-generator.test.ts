import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CanvasFactory } from '@/processing/raster/ImageOps';
import {
  computeThumbnailDimensions,
  generateThumbnailFromBlob,
  generateThumbnailFromSource,
} from '@/processing/thumbnails';

function makeMockCanvasFactory(preferredMime = 'image/webp'): CanvasFactory {
  return (w: number, h: number) => {
    const drawImage = vi.fn();
    const putImageData = vi.fn();
    const canvas = {
      width: w,
      height: h,
      getContext: () => ({
        imageSmoothingEnabled: true,
        imageSmoothingQuality: 'high',
        drawImage,
        putImageData,
      }),
      convertToBlob: vi.fn(async (opts?: { type?: string }) => {
        if (opts?.type === 'image/webp' && preferredMime !== 'image/webp') {
          // Simulate browser falling back to PNG bytes when WebP unsupported
          return new Blob([new Uint8Array(64)], { type: 'image/png' });
        }
        return new Blob([new Uint8Array(48)], { type: opts?.type ?? 'image/png' });
      }),
    };
    return canvas as unknown as HTMLCanvasElement;
  };
}

describe('ThumbnailGenerator', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('computes aspect-preserving thumbnail dimensions without upscaling smaller images', () => {
    expect(computeThumbnailDimensions(1920, 1080, 400)).toEqual({ width: 400, height: 225 });
    expect(computeThumbnailDimensions(800, 1600, 400)).toEqual({ width: 200, height: 400 });
    expect(computeThumbnailDimensions(240, 120, 400)).toEqual({ width: 240, height: 120 });
  });

  it('encodes WebP when supported and gracefully falls back to PNG when unavailable', async () => {
    const source = { width: 1600, height: 900 } as unknown as CanvasImageSource;

    const webp = await generateThumbnailFromSource(source, 1600, 900, {
      maxLongEdge: 400,
      preferredMimeType: 'image/webp',
      canvasFactory: makeMockCanvasFactory('image/webp'),
    });
    expect(webp.mimeType).toBe('image/webp');
    expect(webp.width).toBe(400);
    expect(webp.height).toBe(225);
    expect(webp.byteSize).toBeGreaterThan(0);

    const fallback = await generateThumbnailFromSource(source, 1600, 900, {
      maxLongEdge: 400,
      preferredMimeType: 'image/webp',
      canvasFactory: makeMockCanvasFactory('image/png'),
    });
    expect(fallback.mimeType).toBe('image/png');
  });

  it('closes decoded ImageBitmap in finally even when thumbnail encoding throws', async () => {
    const close = vi.fn();
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => ({ width: 800, height: 600, close })),
    );

    const failingFactory: CanvasFactory = (w, h) =>
      ({
        width: w,
        height: h,
        getContext: () => ({
          imageSmoothingEnabled: true,
          imageSmoothingQuality: 'high',
          drawImage: vi.fn(),
        }),
        convertToBlob: vi.fn(async () => {
          throw new Error('encode crash');
        }),
      }) as unknown as HTMLCanvasElement;

    await expect(
      generateThumbnailFromBlob(new Blob([new Uint8Array(10)], { type: 'image/png' }), {
        canvasFactory: failingFactory,
      }),
    ).rejects.toThrow('encode crash');

    expect(close).toHaveBeenCalledTimes(1);
  });
});
