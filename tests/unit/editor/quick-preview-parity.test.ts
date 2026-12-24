import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  addLayer,
  createStudioDocument,
  quickPreviewAnnotationsToLayers,
  type QuickPreviewAnnotation,
  type ShapeLayer,
  type StudioDocument,
} from '@/domain/documents';
import { renderShapeLayer } from '@/editor/layers';
import { renderDocument } from '@/editor/renderer';
import { createCanvasSpy } from './canvas-spy';

const FAKE_IMG = {
  width: 1200,
  height: 800,
  naturalWidth: 1200,
  naturalHeight: 800,
} as unknown as CanvasImageSource;

describe('Quick Preview -> Studio layer render parity (#226)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('converts and renders all 5 Quick Preview tools with single-point dot, transparent rect fill, and padded blur alignment', () => {
    const backdropSpies: Array<ReturnType<typeof createCanvasSpy>> = [];
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
      this: HTMLCanvasElement,
    ) {
      const s = createCanvasSpy(Math.max(1, this.width || 100), Math.max(1, this.height || 100));
      backdropSpies.push(s);
      return s.ctx;
    });

    const imageTransform = {
      x: 100,
      y: 80,
      width: 600,
      height: 400,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
    };

    const annotations: QuickPreviewAnnotation[] = [
      {
        id: 'qp_dot',
        tool: 'draw',
        color: '#F87171',
        strokeWidth: 8,
        points: [{ x: 200, y: 100 }], // single-point tap dot
      },
      {
        id: 'qp_hl',
        tool: 'highlight',
        color: '#FBBF24',
        strokeWidth: 24,
        points: [
          { x: 100, y: 200 },
          { x: 400, y: 200 },
          { x: 500, y: 220 },
        ],
      },
      {
        id: 'qp_arrow',
        tool: 'arrow',
        color: '#B9A6FF',
        strokeWidth: 6,
        x1: 200,
        y1: 300,
        x2: 600,
        y2: 500,
      },
      {
        id: 'qp_rect',
        tool: 'rect',
        color: '#34D399',
        strokeWidth: 4,
        x: 50,
        y: 60,
        width: 300,
        height: 200,
      },
      {
        id: 'qp_blur',
        tool: 'blur',
        intensity: 14,
        x: 700,
        y: 120,
        width: 240,
        height: 160,
      },
    ];

    const layers = quickPreviewAnnotationsToLayers(annotations, imageTransform, {
      width: 1200,
      height: 800,
    });
    expect(layers).toHaveLength(5);

    // Stroke-only rect (undefined or explicit 'transparent') MUST skip ctx.fill() completely
    const rectLayer = layers.find((l) => l.type === 'shape') as ShapeLayer;
    expect(rectLayer.fill).toBeUndefined();
    const shapeSpy = createCanvasSpy(800, 600);
    renderShapeLayer(shapeSpy.ctx, rectLayer);
    renderShapeLayer(shapeSpy.ctx, { ...rectLayer, fill: 'transparent' });
    expect(shapeSpy.calls.some((c) => c.op === 'fill')).toBe(false);
    expect(shapeSpy.calls.filter((c) => c.op === 'stroke')).toHaveLength(2);

    // Render full padded document containing screenshot + all 5 converted Quick Preview layers
    let doc: StudioDocument = createStudioDocument({
      id: 'doc_qp',
      width: 800,
      height: 560,
      background: { type: 'solid', color: '#050507' },
    });
    doc = {
      ...doc,
      canvas: { ...doc.canvas, padding: { top: 40, right: 40, bottom: 40, left: 40 } },
    };
    doc = addLayer(doc, {
      id: 'img_base',
      name: 'Screenshot',
      type: 'image',
      assetId: 'shot_1',
      fit: 'contain',
      visible: true,
      locked: false,
      opacity: 1,
      transform: imageTransform,
    });
    for (const layer of layers) {
      doc = addLayer(doc, layer);
    }

    const spy = createCanvasSpy(800, 560);
    const res = renderDocument(spy.ctx, doc, { shot_1: FAKE_IMG });
    expect(res.drawnLayers).toBe(6);

    // Single-point tap dot emits moveTo + lineTo(+0.01) so round-cap renders full stroke diameter
    expect(
      spy.calls.some(
        (c) =>
          c.op === 'lineTo' && typeof c.args[0] === 'number' && Math.abs(c.args[0] - 0.01) < 1e-6,
      ),
    ).toBe(true);

    // Confirm backdrop sync did NOT emit an extra padded translate matching insetOffset (40px)
    const backdropHasExtraInset = backdropSpies.some((bs) =>
      bs.calls.some((c) => c.op === 'translate' && Number(c.args[0]) === 40),
    );
    expect(backdropHasExtraInset).toBe(false);
  });
});
