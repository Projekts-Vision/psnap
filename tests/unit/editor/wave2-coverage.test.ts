import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GroupLayer, ImageLayer, RedactionLayer, StudioDocument } from '@/domain/documents';
import { addLayer, createStudioDocument } from '@/domain/documents';
import { renderImageLayer } from '@/editor/layers';
import { InteractiveCanvasController, renderDocument } from '@/editor/renderer';
import { runExportWorker } from '@/processing/workers';
import { createCanvasSpy } from './canvas-spy';

const FAKE_IMG = {
  width: 600,
  height: 400,
  naturalWidth: 600,
  naturalHeight: 400,
} as unknown as CanvasImageSource;

describe('Wave 1/2 renderer, image shadow, panMode & worker edge cases', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('applies canvas padding inset scaling, skips redaction groups in backdrop sync, and disposes backdrop canvas', () => {
    const createdCanvases: HTMLCanvasElement[] = [];
    const origCreate = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
      const el = origCreate(tagName);
      if (tagName.toLowerCase() === 'canvas') {
        createdCanvases.push(el as HTMLCanvasElement);
      }
      return el;
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
      this: HTMLCanvasElement,
    ) {
      return createCanvasSpy(Math.max(1, this.width || 100), Math.max(1, this.height || 100)).ctx;
    });

    const mask: RedactionLayer = {
      id: 'm1',
      name: 'Secret',
      type: 'redaction',
      mode: 'blur',
      visible: true,
      locked: false,
      opacity: 1,
      transform: { x: 40, y: 40, width: 120, height: 60, rotation: 0, scaleX: 1, scaleY: 1 },
    };
    const group: GroupLayer = {
      id: 'grp_red',
      name: 'Redacted Group',
      type: 'group',
      visible: true,
      locked: false,
      opacity: 1,
      childIds: ['m1'],
      transform: { x: 40, y: 40, width: 120, height: 60, rotation: 0, scaleX: 1, scaleY: 1 },
    };

    let doc: StudioDocument = createStudioDocument({
      id: 'd_pad',
      width: 1000,
      height: 600,
      background: { type: 'solid', color: '#050507' },
    });
    doc = {
      ...doc,
      canvas: {
        ...doc.canvas,
        padding: { top: 48, right: 48, bottom: 48, left: 48 },
      },
    };
    doc = addLayer(doc, {
      id: 'img_pad',
      name: 'Shot',
      type: 'image',
      assetId: 'a1',
      fit: 'contain',
      visible: true,
      locked: false,
      opacity: 1,
      transform: { x: 100, y: 60, width: 800, height: 480, rotation: 0, scaleX: 1, scaleY: 1 },
    });
    doc = addLayer(addLayer(doc, mask), group);

    const spy = createCanvasSpy(1000, 600);
    const res = renderDocument(spy.ctx, doc, { a1: FAKE_IMG }, { includeGuides: false });
    expect(res.drawnLayers).toBe(2);

    // Confirm inset translate/scale was emitted for canvas padding
    expect(spy.calls.some((c) => c.op === 'translate' && Number(c.args[0]) > 0)).toBe(true);
    expect(spy.calls.some((c) => c.op === 'scale' && Number(c.args[0]) < 1)).toBe(true);

    // Confirm scratch backdrop canvas was zero-sized in finally (no retained GPU/RAM leak)
    for (const c of createdCanvases) {
      expect(c.width).toBe(0);
      expect(c.height).toBe(0);
    }
  });

  it('renders ImageLayer rounded/squircle drop shadows via scratch canvas and disposes scratch dimensions', () => {
    const createdCanvases: HTMLCanvasElement[] = [];
    const origCreate = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
      const el = origCreate(tagName);
      if (tagName.toLowerCase() === 'canvas') {
        createdCanvases.push(el as HTMLCanvasElement);
      }
      return el;
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
      this: HTMLCanvasElement,
    ) {
      return createCanvasSpy(Math.max(1, this.width || 100), Math.max(1, this.height || 100)).ctx;
    });

    const spy = createCanvasSpy(800, 600);
    const img: ImageLayer = {
      id: 'i_shadow',
      name: 'Alpha PNG',
      type: 'image',
      assetId: 'png_alpha',
      fit: 'contain',
      visible: true,
      locked: false,
      opacity: 0.85,
      borderRadius: 16,
      metadata: { maskShape: 'squircle' },
      shadow: { color: 'rgba(0,0,0,0.5)', offsetX: 0, offsetY: 12, blur: 24, spread: 0 },
      transform: { x: 20, y: 20, width: 320, height: 240, rotation: 0, scaleX: 1, scaleY: 1 },
    };
    renderImageLayer(spy.ctx, img, { png_alpha: FAKE_IMG });
    expect(spy.calls.some((c) => c.op === 'drawImage')).toBe(true);
    expect(createdCanvases.length).toBeGreaterThanOrEqual(1);
    for (const c of createdCanvases) {
      expect(c.width).toBe(0);
      expect(c.height).toBe(0);
    }

    // Shadow without borderRadius takes direct draw path
    renderImageLayer(spy.ctx, { ...img, borderRadius: 0 }, { png_alpha: FAKE_IMG });
    expect(spy.calls.filter((c) => c.op === 'drawImage').length).toBeGreaterThanOrEqual(2);
  });

  it('toggles InteractiveCanvasController.setPanMode for Hand tool left-drag panning', () => {
    const spy = createCanvasSpy(800, 600);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
      this: HTMLCanvasElement,
    ) {
      return createCanvasSpy(Math.max(1, this.width || 100), Math.max(1, this.height || 100)).ctx;
    });
    const canvas = document.createElement('canvas');
    vi.spyOn(canvas, 'getContext').mockReturnValue(spy.ctx);
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 800,
      bottom: 600,
      width: 800,
      height: 600,
      toJSON: () => ({}),
    });
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(16);
      return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());

    const ctrl = new InteractiveCanvasController(canvas, {
      document: createStudioDocument({ id: 'd_pan', width: 800, height: 600 }),
    });
    const beforePan = ctrl.getViewport();

    ctrl.setPanMode(true);
    expect(ctrl.isSpacePanning()).toBe(true);
    canvas.dispatchEvent(new MouseEvent('pointerdown', { clientX: 200, clientY: 200, button: 0 }));
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: 260, clientY: 230 }));
    window.dispatchEvent(new MouseEvent('pointerup'));
    const afterPan = ctrl.getViewport();
    expect(afterPan.panX).toBeCloseTo(beforePan.panX + 60, 1);
    expect(afterPan.panY).toBeCloseTo(beforePan.panY + 30, 1);

    ctrl.setPanMode(false);
    expect(ctrl.isSpacePanning()).toBe(false);
    ctrl.destroy();
  });

  it('aborts runExportWorker cleanly mid-stitching on main-thread fallback', async () => {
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
        async convertToBlob() {
          return new Blob([new Uint8Array(32)], { type: 'image/png' });
        }
      },
    );

    const ac = new AbortController();
    const tileBytes = new Uint8ClampedArray(2 * 2 * 4).buffer;
    await expect(
      runExportWorker(
        {
          width: 4,
          height: 2,
          format: 'png',
          tiles: [
            { x: 0, y: 0, width: 2, height: 2, rgba: tileBytes.slice(0) },
            { x: 2, y: 0, width: 2, height: 2, rgba: tileBytes.slice(0) },
          ],
        },
        {
          forceMainThread: true,
          signal: ac.signal,
          onProgress: (p) => {
            if (p.completed === 1) ac.abort();
          },
        },
      ),
    ).rejects.toThrow(/cancelled/i);
  });
});
