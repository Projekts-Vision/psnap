import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CanvasFactory } from '@/processing/raster/ImageOps';
import {
  buildExportFilename,
  encodeCanvas,
  encodeJpeg,
  encodePng,
  encodeWebp,
  estimateEncodedBytes,
  getMimeTypeForFormat,
  writePngToClipboard,
} from '@/export/encoders/ImageEncoders';

function makeFactory(size = 128): { factory: CanvasFactory; fillRect: ReturnType<typeof vi.fn> } {
  const fillRect = vi.fn();
  const factory: CanvasFactory = (w, h) =>
    ({
      width: w,
      height: h,
      getContext: () => ({
        fillStyle: '#000000',
        fillRect,
        drawImage: vi.fn(),
        putImageData: vi.fn(),
      }),
      convertToBlob: vi.fn(async (opts?: { type?: string }) => {
        return new Blob([new Uint8Array(size)], { type: opts?.type ?? 'image/png' });
      }),
    }) as unknown as HTMLCanvasElement;
  return { factory, fillRect };
}

describe('ImageEncoders', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sanitizes filenames, strips traversal, and normalizes .jpeg -> .jpg', () => {
    expect(buildExportFilename('../../secret/report:final?.jpeg', 'jpeg')).not.toMatch(/[\\/]/);
    expect(buildExportFilename('photo.jpeg', 'jpeg')).toBe('photo.jpg');
    expect(buildExportFilename('dashboard', 'png')).toBe('dashboard.png');
    expect(buildExportFilename('card', 'webp')).toBe('card.webp');
    expect(buildExportFilename('   ', 'png')).toBe('psnap-export.png');
    expect(getMimeTypeForFormat('jpeg')).toBe('image/jpeg');
  });

  it('estimates encoded byte sizes plausibly across formats, alpha, and quality', () => {
    expect(estimateEncodedBytes(0, 100, 'png')).toBe(0);
    const pngOpaque = estimateEncodedBytes(1920, 1080, 'png', 1, false);
    const pngAlpha = estimateEncodedBytes(1920, 1080, 'png', 1, true);
    expect(pngAlpha).toBeGreaterThan(pngOpaque);

    const jpgLow = estimateEncodedBytes(1920, 1080, 'jpeg', 0.4);
    const jpgHigh = estimateEncodedBytes(1920, 1080, 'jpeg', 0.95);
    expect(jpgHigh).toBeGreaterThan(jpgLow);

    const webp = estimateEncodedBytes(1920, 1080, 'webp', 0.8);
    expect(webp).toBeGreaterThan(1024);
  });

  it('encodes PNG, flattened JPEG, and WebP, rejecting empty blobs', async () => {
    const { factory, fillRect } = makeFactory(256);
    const srcCanvas = factory(800, 600);

    const png = await encodePng(srcCanvas, { filename: 'shot', canvasFactory: factory });
    expect(png.mimeType).toBe('image/png');
    expect(png.filename).toBe('shot.png');
    expect(png.byteSize).toBe(256);

    const jpg = await encodeJpeg(srcCanvas, {
      filename: 'shot.jpeg',
      quality: 0.85,
      jpegBackground: '#0c0c11',
      canvasFactory: factory,
    });
    expect(jpg.mimeType).toBe('image/jpeg');
    expect(jpg.filename).toBe('shot.jpg');
    expect(fillRect).toHaveBeenCalledWith(0, 0, 800, 600);

    const webp = await encodeWebp(srcCanvas, { filename: 'shot', canvasFactory: factory });
    expect(webp.mimeType).toBe('image/webp');

    const { factory: emptyFactory } = makeFactory(0);
    await expect(encodeCanvas(emptyFactory(10, 10), { format: 'png' })).rejects.toThrow(/empty/i);
  });

  it('validates PNG MIME and ClipboardItem availability before writing to clipboard', async () => {
    class MockClipboardItem {
      constructor(public readonly items: Record<string, Blob>) {}
    }
    vi.stubGlobal('ClipboardItem', MockClipboardItem);

    const write = vi.fn(async () => {});
    const pngBlob = new Blob([new Uint8Array(12)], { type: 'image/png' });
    await writePngToClipboard(pngBlob, { write });
    expect(write).toHaveBeenCalledTimes(1);

    const jpgBlob = new Blob([new Uint8Array(12)], { type: 'image/jpeg' });
    await expect(writePngToClipboard(jpgBlob, { write })).rejects.toThrow(/image\/png/i);
    await expect(writePngToClipboard(pngBlob, undefined)).rejects.toThrow(/not supported/i);
  });
});
