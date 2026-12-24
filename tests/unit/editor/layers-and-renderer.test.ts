import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  AnnotationLayer,
  BackgroundDefinition,
  FrameLayer,
  GroupLayer,
  ImageLayer,
  RedactionLayer,
  ShapeLayer,
  StudioDocument,
  TextLayer,
} from '@/domain/documents';
import { addLayer, createStudioDocument } from '@/domain/documents';
import {
  getFrameContentRect,
  hitTestAnnotationLayer,
  hitTestFrameLayer,
  hitTestImageLayer,
  hitTestRedactionLayer,
  hitTestShapeLayer,
  hitTestTextLayer,
  renderAnnotationLayer,
  renderBackground,
  renderFrameLayer,
  renderGroupLayer,
  renderImageLayer,
  renderRedactionLayer,
  renderShapeLayer,
  renderTextLayer,
  type LayerRenderContext,
} from '@/editor/layers';
import {
  InteractiveCanvasController,
  getDocumentShadowBleed,
  renderDocument,
  renderOverlayChrome,
} from '@/editor/renderer';
import { createCanvasSpy } from './canvas-spy';

const FAKE_IMG = {
  width: 800,
  height: 600,
  naturalWidth: 800,
  naturalHeight: 600,
} as unknown as CanvasImageSource;

function makeRenderCtx(
  doc: StudioDocument,
  width = 1000,
  height = 700,
): {
  spy: ReturnType<typeof createCanvasSpy>;
  rctx: LayerRenderContext;
} {
  const spy = createCanvasSpy(width, height);
  const rctx: LayerRenderContext = {
    ctx: spy.ctx,
    doc,
    assets: { img_1: FAKE_IMG, tex_1: FAKE_IMG },
    textures: { tex_1: FAKE_IMG },
    backdropCanvas: null,
    renderScale: 1,
    isPreview: true,
    visited: new Set<string>(),
  };
  return { spy, rctx };
}

describe('Layer renderers & hit-testers (all layer types & variants)', () => {
  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
      this: HTMLCanvasElement,
    ) {
      return createCanvasSpy(Math.max(1, this.width || 100), Math.max(1, this.height || 100)).ctx;
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders all 6 BackgroundDefinition types including checkerboard, texture, and image fits', () => {
    const bgs: BackgroundDefinition[] = [
      { type: 'transparent' },
      { type: 'solid', color: '#050507' },
      {
        type: 'linear-gradient',
        angleDeg: 135,
        stops: [
          { offset: 0, color: '#050507' },
          { offset: 1, color: '#13131b' },
        ],
      },
      {
        type: 'radial-gradient',
        centerX: 0.5,
        centerY: 0.5,
        radius: 0.8,
        stops: [
          { offset: 0, color: '#B9A6FF' },
          { offset: 1, color: '#050507' },
        ],
      },
      { type: 'texture', textureId: 'tex_1', baseColor: '#050507', opacity: 0.8, scale: 1 },
      { type: 'image', assetId: 'img_1', fit: 'cover', opacity: 0.9, blur: 4 },
      { type: 'image', assetId: 'img_1', fit: 'contain', opacity: 1 },
      { type: 'image', assetId: 'img_1', fit: 'tile', opacity: 0.7 },
    ];

    for (const bg of bgs) {
      const spy = createCanvasSpy(400, 300);
      renderBackground(spy.ctx, bg, 400, 300, {
        includeCheckerboard: bg.type === 'transparent',
        assets: { img_1: FAKE_IMG },
        textures: { tex_1: FAKE_IMG },
      });
      expect(spy.calls.length, bg.type).toBeGreaterThan(0);
    }
  });

  it('renders all 6 FrameLayer kinds across dark/light/custom themes and computes content rects', () => {
    const kinds: FrameLayer['frameKind'][] = [
      'browser',
      'window-minimal',
      'desktop',
      'tablet',
      'mobile',
      'none',
    ];
    const themes: FrameLayer['theme'][] = ['dark', 'light', 'custom'];

    for (const frameKind of kinds) {
      for (const theme of themes) {
        const frame: FrameLayer = {
          id: `f_${frameKind}_${theme}`,
          name: frameKind,
          type: 'frame',
          frameKind,
          theme,
          title: 'Demo',
          addressLabel: 'https://local.test',
          backgroundColor: '#1a1a24',
          borderColor: '#B9A6FF',
          padding: 8,
          showControls: true,
          childLayerIds: [],
          visible: true,
          locked: false,
          opacity: 1,
          borderRadius: 12,
          transform: { x: 20, y: 20, width: 400, height: 300, rotation: 0, scaleX: 1, scaleY: 1 },
        };
        const spy = createCanvasSpy(500, 400);
        renderFrameLayer(spy.ctx, frame);
        const contentRect = getFrameContentRect(frame);
        expect(contentRect.width).toBeGreaterThan(0);
        expect(contentRect.height).toBeGreaterThan(0);
        expect(hitTestFrameLayer({ x: 100, y: 100 }, frame)).toBe(true);
        expect(hitTestFrameLayer({ x: 0, y: 0 }, frame)).toBe(false);
      }
    }
  });

  it('renders ImageLayer, TextLayer, all 5 ShapeLayer kinds, and RedactionLayer modes', () => {
    const doc = createStudioDocument({ id: 'd_layers', width: 800, height: 600 });
    const { spy, rctx } = makeRenderCtx(doc);

    const img: ImageLayer = {
      id: 'i1',
      name: 'Img',
      type: 'image',
      assetId: 'img_1',
      fit: 'cover',
      crop: { x: 10, y: 10, width: 400, height: 300 },
      borderRadius: 16,
      border: { color: '#B9A6FF', width: 2 },
      filters: { brightness: 1.1, contrast: 1.05, saturation: 1.1, blur: 1 },
      shadow: { color: 'rgba(0,0,0,0.4)', offsetX: 0, offsetY: 8, blur: 16, spread: 0 },
      visible: true,
      locked: false,
      opacity: 0.95,
      transform: { x: 20, y: 20, width: 320, height: 220, rotation: 0, scaleX: 1, scaleY: 1 },
    };
    renderImageLayer(spy.ctx, img, rctx.assets);
    expect(hitTestImageLayer({ x: 100, y: 100 }, img)).toBe(true);

    // Missing asset draws safe placeholder without crashing
    renderImageLayer(spy.ctx, { ...img, assetId: 'missing' }, rctx.assets);
    renderImageLayer(spy.ctx, { ...img, fit: 'fill' }, rctx.assets);
    renderImageLayer(spy.ctx, { ...img, fit: 'contain' }, rctx.assets);

    const text: TextLayer = {
      id: 't1',
      name: 'Heading',
      type: 'text',
      text: 'Hello world from P-Snap superlongunbreakablewordhere\nLine 2',
      backgroundColor: '#13131b',
      padding: { top: 6, right: 12, bottom: 6, left: 12 },
      borderRadius: 8,
      shadow: { color: 'rgba(0,0,0,0.5)', offsetX: 0, offsetY: 2, blur: 4, spread: 0 },
      visible: true,
      locked: false,
      opacity: 1,
      transform: { x: 40, y: 260, width: 180, height: 120, rotation: 0, scaleX: 1, scaleY: 1 },
      style: {
        fontFamily: 'Outfit',
        fontSize: 18,
        fontWeight: 600,
        lineHeight: 1.3,
        letterSpacing: 1,
        color: '#F4F4F8',
        align: 'center',
        verticalAlign: 'middle',
        italic: true,
        underline: true,
      },
    };
    renderTextLayer(spy.ctx, text);
    expect(hitTestTextLayer({ x: 80, y: 300 }, text)).toBe(true);

    const shapes: ShapeLayer['shape'][] = ['rect', 'ellipse', 'line', 'polygon', 'star'];
    for (const s of shapes) {
      const layer: ShapeLayer = {
        id: `s_${s}`,
        name: s,
        type: 'shape',
        shape: s,
        fill: '#B9A6FF',
        stroke: { color: '#F4F4F8', width: 2, dash: [4, 2] },
        borderRadius: s === 'rect' ? 8 : undefined,
        points:
          s === 'polygon'
            ? [
                { x: 0, y: 0 },
                { x: 60, y: 0 },
                { x: 30, y: 50 },
              ]
            : undefined,
        visible: true,
        locked: false,
        opacity: 0.9,
        transform: { x: 10, y: 10, width: 80, height: 60, rotation: 0, scaleX: 1, scaleY: 1 },
      };
      renderShapeLayer(spy.ctx, layer);
      expect(hitTestShapeLayer({ x: 50, y: 40 }, layer), s).toBe(true);
    }

    // All 3 redaction modes
    for (const mode of ['mask', 'blur', 'pixelate'] as const) {
      const r: RedactionLayer = {
        id: `r_${mode}`,
        name: mode,
        type: 'redaction',
        mode,
        color: '#050507',
        intensity: 14,
        visible: true,
        locked: false,
        opacity: 0.5,
        transform: { x: 100, y: 100, width: 120, height: 48, rotation: 0, scaleX: 1, scaleY: 1 },
      };
      renderRedactionLayer(spy.ctx, r, rctx);
      expect(hitTestRedactionLayer({ x: 120, y: 120 }, r)).toBe(true);
    }
    // Blur/pixelate with backdrop canvas present
    const fakeBackdrop = createCanvasSpy(800, 600).canvas;
    renderRedactionLayer(
      spy.ctx,
      {
        id: 'r_b2',
        name: 'Blur',
        type: 'redaction',
        mode: 'blur',
        intensity: 10,
        visible: true,
        locked: false,
        opacity: 1,
        transform: { x: 10, y: 10, width: 100, height: 40, rotation: 0, scaleX: 1, scaleY: 1 },
      },
      { ...rctx, backdropCanvas: fakeBackdrop },
    );
    renderRedactionLayer(
      spy.ctx,
      {
        id: 'r_p2',
        name: 'Pixelate',
        type: 'redaction',
        mode: 'pixelate',
        intensity: 8,
        visible: true,
        locked: false,
        opacity: 1,
        transform: { x: 10, y: 10, width: 100, height: 40, rotation: 0, scaleX: 1, scaleY: 1 },
      },
      { ...rctx, backdropCanvas: fakeBackdrop },
    );
  });

  it('renders all 12 AnnotationLayer kinds and handles group recursion with cycle protection', () => {
    const kinds: AnnotationLayer['kind'][] = [
      'freehand',
      'line',
      'arrow',
      'curved-arrow',
      'rect',
      'ellipse',
      'label',
      'highlight',
      'step',
      'callout',
      'magnifier',
      'measurement',
    ];

    const doc = createStudioDocument({ id: 'd_ann', width: 800, height: 600 });
    const { spy, rctx } = makeRenderCtx(doc);
    rctx.backdropCanvas = createCanvasSpy(800, 600).canvas;

    for (const kind of kinds) {
      const layer: AnnotationLayer = {
        id: `a_${kind}`,
        name: kind,
        type: 'annotation',
        kind,
        text: kind === 'label' || kind === 'callout' ? 'Annotated!' : undefined,
        stepNumber: kind === 'step' ? 3 : undefined,
        measurementLabel: kind === 'measurement' ? '140 px' : undefined,
        magnification: kind === 'magnifier' ? 2 : undefined,
        points: [
          { x: 0, y: 0 },
          { x: 60, y: 20 },
          { x: 120, y: 60 },
        ],
        controlPoints: kind === 'curved-arrow' ? [{ x: 60, y: -20 }] : undefined,
        arrowHead: kind === 'arrow' || kind === 'curved-arrow' ? 'triangle' : 'none',
        fill: '#B9A6FF',
        stroke: { color: '#F4F4F8', width: 2 },
        textColor: '#050507',
        borderRadius: 8,
        visible: true,
        locked: false,
        opacity: 1,
        transform: { x: 40, y: 40, width: 120, height: 60, rotation: 0, scaleX: 1, scaleY: 1 },
      };
      renderAnnotationLayer(spy.ctx, layer, rctx);
      expect(typeof hitTestAnnotationLayer({ x: 80, y: 70 }, layer)).toBe('boolean');
    }

    // Group recursion + cycle guard
    const child: ShapeLayer = {
      id: 'child_s',
      name: 'Child',
      type: 'shape',
      shape: 'rect',
      fill: '#34D399',
      visible: true,
      locked: false,
      opacity: 1,
      transform: { x: 10, y: 10, width: 50, height: 50, rotation: 0, scaleX: 1, scaleY: 1 },
    };
    const group: GroupLayer = {
      id: 'grp_cyc',
      name: 'Group',
      type: 'group',
      visible: true,
      locked: false,
      opacity: 0.8,
      childIds: ['child_s', 'grp_cyc'], // intentional self-cycle
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0, scaleX: 1, scaleY: 1 },
    };
    const groupDoc = addLayer(addLayer(doc, child), group);
    let childDraws = 0;
    let groupCalls = 0;
    renderGroupLayer(spy.ctx, group, { ...rctx, doc: groupDoc, visited: new Set() }, (l, c) => {
      if (l.type === 'group') {
        groupCalls += 1;
        renderGroupLayer(c.ctx, l, c, () => {
          childDraws += 100; // must NEVER execute on cyclic re-entry
        });
      } else {
        childDraws += 1;
      }
    });
    expect(childDraws).toBe(1);
    expect(groupCalls).toBe(1);
  });

  it('computes shadow bleed and renders SceneRenderer canvasShadow + OverlayChromeRenderer chrome', () => {
    let doc = createStudioDocument({ id: 'd_bleed', width: 800, height: 600 });
    doc = addLayer(doc, {
      id: 'f1',
      name: 'Frame',
      type: 'frame',
      frameKind: 'browser',
      theme: 'dark',
      padding: 0,
      showControls: true,
      childLayerIds: [],
      visible: true,
      locked: false,
      opacity: 1,
      transform: { x: 50, y: 50, width: 400, height: 300, rotation: 0, scaleX: 1, scaleY: 1 },
    });
    doc = addLayer(doc, {
      id: 'red1',
      name: 'Blur',
      type: 'redaction',
      mode: 'blur',
      visible: true,
      locked: false,
      opacity: 1,
      transform: { x: 80, y: 80, width: 100, height: 40, rotation: 0, scaleX: 1, scaleY: 1 },
    });

    expect(getDocumentShadowBleed(doc, 1)).toBeGreaterThanOrEqual(70);
    expect(getDocumentShadowBleed(doc, 2)).toBeGreaterThanOrEqual(140);

    const spy = createCanvasSpy(800, 600);
    const res = renderDocument(
      spy.ctx,
      doc,
      {},
      { includeCanvasShadow: true, includeGuides: true },
    );
    expect(res.drawnLayers).toBe(2);

    // Overlay chrome: hover, snap guides, single handles, multi-select box, marquee, rulers
    renderOverlayChrome(spy.ctx, {
      viewport: { panX: 40, panY: 30, zoom: 1 },
      canvasWidth: 800,
      canvasHeight: 600,
      selectedTransforms: [
        { x: 50, y: 50, width: 200, height: 100, rotation: 0, scaleX: 1, scaleY: 1 },
      ],
      hoveredTransform: {
        x: 300,
        y: 100,
        width: 80,
        height: 80,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
      },
      snapGuides: [
        { axis: 'x', position: 400, start: 0, end: 600, kind: 'canvas-center' },
        { axis: 'y', position: 300, start: 0, end: 800, kind: 'canvas-center' },
      ],
      marqueeRect: { x: 10, y: 10, width: 120, height: 90 },
      showRulers: true,
      surfaceWidth: 800,
      surfaceHeight: 600,
    });
    renderOverlayChrome(spy.ctx, {
      viewport: { panX: 0, panY: 0, zoom: 0.5 },
      canvasWidth: 800,
      canvasHeight: 600,
      selectedTransforms: [
        { x: 10, y: 10, width: 100, height: 100, rotation: 0, scaleX: 1, scaleY: 1 },
        { x: 200, y: 120, width: 100, height: 100, rotation: 0, scaleX: 1, scaleY: 1 },
      ],
      surfaceWidth: 800,
      surfaceHeight: 600,
    });
    expect(spy.calls.length).toBeGreaterThan(20);
  });
});

describe('InteractiveCanvasController', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('mounts, pans, zooms, converts coords, updates overlay/doc/assets, and destroys cleanly', () => {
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

    const doc = addLayer(createStudioDocument({ id: 'd_ctrl', width: 800, height: 600 }), {
      id: 'l1',
      name: 'Box',
      type: 'shape',
      shape: 'rect',
      fill: '#B9A6FF',
      visible: true,
      locked: false,
      opacity: 1,
      transform: { x: 100, y: 100, width: 200, height: 120, rotation: 0, scaleX: 1, scaleY: 1 },
    });

    const onViewportChange = vi.fn();
    const ctrl = new InteractiveCanvasController(canvas, {
      document: doc,
      showRulers: true,
      showGuides: true,
      onViewportChange,
    });

    ctrl.zoomToPercent(100);
    expect(ctrl.getViewport().zoom).toBeCloseTo(1, 2);

    ctrl.setOverlayState({
      selectedIds: ['l1'],
      hoveredId: 'l1',
      showGuides: false,
      showRulers: true,
      marqueeRect: { x: 10, y: 10, width: 40, height: 40 },
    });
    ctrl.zoomToSelection(32);
    expect(ctrl.getViewport().zoom).toBeGreaterThan(1);

    // Live render path (>1.5x zoom)
    ctrl.setViewport({ panX: 0, panY: 0, zoom: 2 });
    ctrl.renderNow();

    // screenToWorld round-trip
    const world = ctrl.screenToWorld(200, 100);
    expect(world).toEqual({ x: 100, y: 50 });

    // Keyboard space pan + pointer drag + wheel zoom
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' }));
    expect(ctrl.isSpacePanning()).toBe(true);
    canvas.dispatchEvent(new MouseEvent('pointerdown', { clientX: 100, clientY: 100 }));
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: 140, clientY: 120 }));
    window.dispatchEvent(new MouseEvent('pointerup'));
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space' }));
    expect(ctrl.isSpacePanning()).toBe(false);

    canvas.dispatchEvent(
      new WheelEvent('wheel', { deltaY: -100, clientX: 400, clientY: 300, ctrlKey: true }),
    );
    canvas.dispatchEvent(new WheelEvent('wheel', { deltaX: 20, deltaY: 10 }));

    ctrl.setDocument(doc);
    ctrl.setAssets({ a: FAKE_IMG }, { t: FAKE_IMG });
    expect(onViewportChange).toHaveBeenCalled();

    ctrl.destroy();
    // Calls after destroy are safe no-ops
    ctrl.requestRender();
    ctrl.renderNow();
    vi.unstubAllGlobals();
  });
});
