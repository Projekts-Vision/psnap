import { describe, expect, it } from 'vitest';
import {
  addLayer,
  createStudioDocument,
  type AnnotationLayer,
  type RedactionLayer,
  type ShapeLayer,
} from '@/domain/documents';
import {
  STUDIO_TOOLS,
  applyResizeDelta,
  computeRotationDegrees,
  createFrameLayer,
  createImageLayer,
  createLayerForTool,
  getNextStepNumber,
  normalizeDragRect,
  type StudioToolId,
} from '@/editor/tools';

describe('toolFactory & geometry helpers', () => {
  it('defines all 18 Studio tools and normalizes inverted drag rectangles with minSize', () => {
    expect(STUDIO_TOOLS).toHaveLength(18);
    expect(normalizeDragRect({ x: 200, y: 150 }, { x: 100, y: 50 })).toEqual({
      x: 100,
      y: 50,
      width: 100,
      height: 100,
    });
    expect(normalizeDragRect({ x: 10, y: 10 }, { x: 12, y: 14 }, 24)).toEqual({
      x: 10,
      y: 10,
      width: 24,
      height: 24,
    });
  });

  it('creates ImageLayer and FrameLayer with aspect-fit clamping and defaults', () => {
    const img = createImageLayer({
      assetId: 'asset_1',
      name: 'Hero',
      width: 3000,
      height: 1500,
      canvasWidth: 1000,
      canvasHeight: 800,
      padding: 50,
    });
    expect(img.type).toBe('image');
    expect(img.transform.width).toBe(900);
    expect(img.transform.height).toBe(450);
    expect(img.transform.x).toBe(50);
    expect(img.transform.y).toBe(175);

    const browser = createFrameLayer({
      frameKind: 'browser',
      theme: 'dark',
      x: 20,
      y: 30,
      width: 800,
      height: 500,
      childLayerIds: [img.id],
    });
    expect(browser.chromeHeight).toBe(40);
    expect(browser.name).toBe('Browser Frame');

    const mobile = createFrameLayer({
      frameKind: 'mobile',
      theme: 'light',
      x: 0,
      y: 0,
      width: 390,
      height: 844,
      addressLabel: 'https://m.example.local',
    });
    expect(mobile.chromeHeight).toBe(0);
    expect(mobile.addressLabel).toBe('https://m.example.local');
  });

  it('creates layers for all 18 tool IDs and increments numbered steps sequentially', () => {
    let doc = createStudioDocument({ id: 'd_tools', width: 1200, height: 800 });

    // Non-creating tools return null
    for (const tool of ['select', 'hand', 'crop'] as const) {
      expect(
        createLayerForTool({ tool, doc, start: { x: 10, y: 10 }, end: { x: 100, y: 100 } }),
      ).toBeNull();
    }

    const creatingTools: StudioToolId[] = [
      'text',
      'shape-rect',
      'shape-ellipse',
      'line',
      'arrow',
      'curved-arrow',
      'freehand',
      'highlight',
      'step',
      'callout',
      'magnifier',
      'measurement',
      'redact-mask',
      'redact-blur',
      'redact-pixelate',
    ];

    for (const tool of creatingTools) {
      const layer = createLayerForTool({
        tool,
        doc,
        start: { x: 100, y: 120 },
        end: { x: 260, y: 240 },
        points:
          tool === 'freehand'
            ? [
                { x: 100, y: 120 },
                { x: 140, y: 160 },
                { x: 200, y: 130 },
              ]
            : undefined,
        style: { strokeColor: '#EFE6FF', fillColor: '#13131B', strokeWidth: 4, maskColor: '#000' },
      });
      expect(layer, tool).not.toBeNull();
      if (tool === 'line') {
        expect((layer as ShapeLayer).fill).toBeUndefined();
        expect((layer as ShapeLayer).points).toHaveLength(2);
      }
      if (tool === 'curved-arrow') {
        expect((layer as AnnotationLayer).controlPoints).toHaveLength(1);
      }
      if (tool === 'measurement') {
        expect((layer as AnnotationLayer).measurementLabel).toBe('200 px');
      }
      if (tool === 'redact-mask') {
        expect((layer as RedactionLayer).mode).toBe('mask');
        expect((layer as RedactionLayer).sanitized).toBe(false);
      }
      if (tool === 'redact-blur' || tool === 'redact-pixelate') {
        expect((layer as RedactionLayer).intensity).toBeGreaterThan(0);
      }
      doc = addLayer(doc, layer!);
    }

    expect(getNextStepNumber(doc)).toBe(2);
    const step2 = createLayerForTool({
      tool: 'step',
      doc,
      start: { x: 50, y: 50 },
      end: { x: 50, y: 50 },
    }) as AnnotationLayer;
    expect(step2.stepNumber).toBe(2);

    // Freehand fallback when points array omitted
    const freeFallback = createLayerForTool({
      tool: 'freehand',
      doc,
      start: { x: 10, y: 10 },
      end: { x: 40, y: 30 },
    }) as AnnotationLayer;
    expect(freeFallback.points).toHaveLength(2);
  });

  it('resizes from every handle with aspect lock and computes snapped rotation degrees', () => {
    const initial = { x: 100, y: 100, width: 200, height: 100, rotation: 0, scaleX: 1, scaleY: 1 };

    expect(applyResizeDelta(initial, 'se', 50, 20)).toMatchObject({
      x: 100,
      y: 100,
      width: 250,
      height: 120,
    });
    expect(applyResizeDelta(initial, 'nw', 40, 20)).toMatchObject({
      x: 140,
      y: 120,
      width: 160,
      height: 80,
    });
    // Min size guard prevents negative collapse
    expect(applyResizeDelta(initial, 'nw', 500, 500)).toMatchObject({ width: 12, height: 12 });

    // Preserve aspect ratio via east and north handles
    expect(applyResizeDelta(initial, 'e', 100, 0, true)).toMatchObject({ width: 300, height: 150 });
    expect(applyResizeDelta(initial, 's', 0, 50, true)).toMatchObject({ width: 300, height: 150 });

    const center = { x: 100, y: 100 };
    expect(computeRotationDegrees(center, { x: 100, y: 0 })).toBeCloseTo(0, 1);
    expect(computeRotationDegrees(center, { x: 200, y: 100 })).toBeCloseTo(90, 1);
    expect(computeRotationDegrees(center, { x: 100, y: 200 })).toBeCloseTo(-180, 1);
    expect(computeRotationDegrees(center, { x: 130, y: 10 }, true) % 15).toBeCloseTo(0, 5);
  });
});
