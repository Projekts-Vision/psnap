// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  QuickPreviewOverlay,
  mapClientToImageCoords,
  renderQuickPreviewFrame,
  type QuickPreviewAnnotation,
} from '@/capture/selection';

function makeMockCtx() {
  return {
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    closePath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    quadraticCurveTo: vi.fn(),
    stroke: vi.fn(),
    fill: vi.fn(),
    rect: vi.fn(),
    clip: vi.fn(),
    clearRect: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    drawImage: vi.fn(),
    setLineDash: vi.fn(),
    strokeStyle: '',
    fillStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    globalAlpha: 1,
    imageSmoothingEnabled: true,
  } as unknown as CanvasRenderingContext2D;
}

describe('QuickPreviewOverlay & quickPreviewRenderer', () => {
  const originalImage = globalThis.Image;
  const originalGetContext = HTMLCanvasElement.prototype.getContext;
  const originalToDataURL = HTMLCanvasElement.prototype.toDataURL;
  const originalToBlob = HTMLCanvasElement.prototype.toBlob;
  const originalClipboard = navigator.clipboard;
  const originalClipboardItem = globalThis.ClipboardItem;

  beforeEach(() => {
    document.body.innerHTML = '';

    class MockImage {
      naturalWidth = 800;
      naturalHeight = 500;
      width = 800;
      height = 500;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_value: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    globalThis.Image = MockImage as unknown as typeof Image;

    HTMLCanvasElement.prototype.getContext = vi.fn(() => makeMockCtx()) as never;
    HTMLCanvasElement.prototype.toDataURL = vi.fn(() => 'data:image/png;base64,iVBORw0KGgo=');
    HTMLCanvasElement.prototype.toBlob = vi.fn((cb: BlobCallback) =>
      cb(new Blob(['png'], { type: 'image/png' })),
    );
  });

  afterEach(() => {
    globalThis.Image = originalImage;
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    HTMLCanvasElement.prototype.toDataURL = originalToDataURL;
    HTMLCanvasElement.prototype.toBlob = originalToBlob;
    Object.defineProperty(navigator, 'clipboard', { value: originalClipboard, configurable: true });
    globalThis.ClipboardItem = originalClipboardItem;
  });

  it('maps client coordinates accurately and clamps to natural image bounds', () => {
    const rect = { left: 100, top: 200, width: 400, height: 200 };
    expect(mapClientToImageCoords(300, 300, rect, 1200, 600)).toEqual({ x: 600, y: 300 });
    expect(mapClientToImageCoords(0, 0, rect, 1200, 600)).toEqual({ x: 0, y: 0 });
    expect(mapClientToImageCoords(999, 999, rect, 1200, 600)).toEqual({ x: 1200, y: 600 });
  });

  it('renders all 5 Quick Preview annotation tools plus blur draft box without throwing', () => {
    const base = document.createElement('canvas');
    base.width = 800;
    base.height = 500;
    const target = document.createElement('canvas');
    const annotations: QuickPreviewAnnotation[] = [
      {
        id: 'd1',
        tool: 'draw',
        color: '#F87171',
        strokeWidth: 4,
        points: [
          { x: 10, y: 10 },
          { x: 40, y: 50 },
          { x: 90, y: 60 },
        ],
      },
      {
        id: 'h1',
        tool: 'highlight',
        color: '#FBBF24',
        strokeWidth: 6,
        points: [{ x: 20, y: 80 }],
      },
      {
        id: 'r1',
        tool: 'rect',
        color: '#B9A6FF',
        strokeWidth: 3,
        x: 50,
        y: 50,
        width: 100,
        height: 80,
      },
      {
        id: 'a1',
        tool: 'arrow',
        color: '#34D399',
        strokeWidth: 5,
        x1: 10,
        y1: 20,
        x2: 180,
        y2: 140,
      },
      {
        id: 'b1',
        tool: 'blur',
        intensity: 12,
        x: 200,
        y: 120,
        width: 160,
        height: 60,
      },
    ];
    expect(() => renderQuickPreviewFrame(target, base, annotations, annotations[4])).not.toThrow();
    expect(target.width).toBe(800);
    expect(target.height).toBe(500);
  });

  it('mounts Shadow DOM dialog, auto-copies via clipboard fallback, handles actions & Escape cleanup', async () => {
    const copyFallback = vi.fn(async () => ({ copied: true }));
    const onDownload = vi.fn(async () => undefined);
    const onOpenStudio = vi.fn(async () => undefined);

    Object.defineProperty(navigator, 'clipboard', {
      value: { write: vi.fn(async () => Promise.reject(new Error('CSP blocked'))) },
      configurable: true,
    });
    globalThis.ClipboardItem = class MockClipboardItem {
      constructor(public items: Record<string, Blob>) {}
    } as unknown as typeof ClipboardItem;

    const overlay = new QuickPreviewOverlay();
    const res = await overlay.show({
      captureId: 'cap-1',
      assetId: 'asset-1',
      sourceDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
      width: 800,
      height: 500,
      autoCopy: true,
      onCopyFallback: copyFallback,
      onDownload,
      onOpenStudio,
    });

    expect(res).toEqual({ copied: true, width: 800, height: 500 });
    expect(copyFallback).toHaveBeenCalledTimes(1);
    expect(overlay.isOpen).toBe(true);

    const host = document.querySelector('[data-psnap-overlay="quick-preview"]');
    expect(host).not.toBeNull();
    const shadow = host!.shadowRoot!;
    expect(shadow.querySelector('[role="dialog"]')?.getAttribute('aria-label')).toBe(
      'P-Snap Quick Preview',
    );
    expect(shadow.querySelector('.qp-status-pill')?.getAttribute('data-copied')).toBe('true');

    // Trigger Download and Open in Studio actions
    const downloadBtn = Array.from(shadow.querySelectorAll('button')).find((b) =>
      /Download/i.test(b.textContent ?? ''),
    );
    downloadBtn?.click();
    await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
    expect(onDownload).toHaveBeenCalledTimes(1);

    const studioBtn = Array.from(shadow.querySelectorAll('button')).find((b) =>
      /Open in Studio/i.test(b.textContent ?? ''),
    );
    studioBtn?.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(onOpenStudio).toHaveBeenCalledTimes(1);
    expect(overlay.isOpen).toBe(false);
    expect(document.querySelector('[data-psnap-overlay="quick-preview"]')).toBeNull();

    // Re-open and verify Escape closes cleanly
    await overlay.show({
      captureId: 'cap-2',
      assetId: 'asset-2',
      sourceDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
      autoCopy: false,
    });
    expect(overlay.isOpen).toBe(true);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(overlay.isOpen).toBe(false);
  });
});
