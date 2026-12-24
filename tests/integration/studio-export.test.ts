import { describe, expect, it } from 'vitest';
import type {
  AnnotationLayer,
  FrameLayer,
  ImageLayer,
  RedactionLayer,
  StudioDocument,
  TextLayer,
} from '@/domain/documents';
import { addLayer, createStudioDocument } from '@/domain/documents';
import { renderDocument } from '@/editor/renderer';
import { renderDocumentByTiles, resolveExportDimensions } from '@/export/renderers/TiledExporter';
import type { CanvasFactory } from '@/processing/raster/ImageOps';
import { createCanvasSpy } from '../unit/editor/canvas-spy';

function buildRepresentativeDoc(): StudioDocument {
  let doc = createStudioDocument({
    id: 'doc_parity',
    name: 'Parity Test Composition',
    width: 1200,
    height: 800,
    background: {
      type: 'linear-gradient',
      angleDeg: 135,
      stops: [
        { offset: 0, color: '#050507' },
        { offset: 0.5, color: '#13131b' },
        { offset: 1, color: '#241c3a' },
      ],
    },
    now: 1,
  });

  doc = {
    ...doc,
    canvas: {
      ...doc.canvas,
      guides: [{ id: 'guide_1', axis: 'x', position: 600 }],
    },
  };

  const frame: FrameLayer = {
    id: 'frame_browser',
    name: 'Browser Frame',
    type: 'frame',
    frameKind: 'browser',
    theme: 'dark',
    title: 'P-Snap Preview',
    addressLabel: 'https://example.local/dashboard',
    padding: 0,
    showControls: true,
    childLayerIds: ['img_main'],
    visible: true,
    locked: false,
    opacity: 1,
    borderRadius: 14,
    transform: { x: 100, y: 80, width: 1000, height: 640, rotation: 0, scaleX: 1, scaleY: 1 },
  };

  const image: ImageLayer = {
    id: 'img_main',
    name: 'Captured Viewport',
    type: 'image',
    assetId: 'asset_capture_1',
    fit: 'cover',
    visible: true,
    locked: false,
    opacity: 1,
    borderRadius: 8,
    transform: { x: 100, y: 124, width: 1000, height: 596, rotation: 0, scaleX: 1, scaleY: 1 },
  };

  const heading: TextLayer = {
    id: 'txt_title',
    name: 'Headline',
    type: 'text',
    text: 'Ship Faster',
    visible: true,
    locked: false,
    opacity: 1,
    backgroundColor: 'rgba(12, 12, 17, 0.85)',
    padding: { top: 8, right: 16, bottom: 8, left: 16 },
    transform: { x: 140, y: 160, width: 320, height: 64, rotation: 0, scaleX: 1, scaleY: 1 },
    style: {
      fontFamily: 'Outfit',
      fontSize: 32,
      fontWeight: 700,
      lineHeight: 1.2,
      color: '#F4F4F8',
      align: 'left',
    },
  };

  const arrow: AnnotationLayer = {
    id: 'ann_arrow',
    name: 'Pointer Arrow',
    type: 'annotation',
    kind: 'arrow',
    points: [
      { x: 0, y: 0 },
      { x: 180, y: 90 },
    ],
    arrowHead: 'triangle',
    stroke: { color: '#B9A6FF', width: 4, lineCap: 'round', lineJoin: 'round' },
    visible: true,
    locked: false,
    opacity: 1,
    transform: { x: 380, y: 260, width: 180, height: 90, rotation: 0, scaleX: 1, scaleY: 1 },
  };

  const step: AnnotationLayer = {
    id: 'ann_step',
    name: 'Step 1',
    type: 'annotation',
    kind: 'step',
    stepNumber: 1,
    fill: '#B9A6FF',
    textColor: '#050507',
    stroke: { color: '#F4F4F8', width: 2 },
    visible: true,
    locked: false,
    opacity: 1,
    transform: { x: 560, y: 240, width: 40, height: 40, rotation: 0, scaleX: 1, scaleY: 1 },
  };

  const callout: AnnotationLayer = {
    id: 'ann_callout',
    name: 'Callout',
    type: 'annotation',
    kind: 'callout',
    text: 'Private area redacted',
    fill: '#13131b',
    textColor: '#F4F4F8',
    stroke: { color: '#B9A6FF', width: 2 },
    visible: true,
    locked: false,
    opacity: 1,
    transform: { x: 640, y: 380, width: 240, height: 72, rotation: 0, scaleX: 1, scaleY: 1 },
  };

  const redaction: RedactionLayer = {
    id: 'redact_mask',
    name: 'Opaque Mask',
    type: 'redaction',
    mode: 'mask',
    color: '#050507',
    sanitized: false,
    visible: true,
    locked: false,
    opacity: 0.2, // Renderer MUST still force globalAlpha = 1 for opaque security masks
    transform: { x: 640, y: 500, width: 220, height: 48, rotation: 0, scaleX: 1, scaleY: 1 },
  };

  doc = addLayer(doc, frame, undefined, 2);
  doc = addLayer(doc, image, undefined, 3);
  doc = addLayer(doc, heading, undefined, 4);
  doc = addLayer(doc, arrow, undefined, 5);
  doc = addLayer(doc, step, undefined, 6);
  doc = addLayer(doc, callout, undefined, 7);
  doc = addLayer(doc, redaction, undefined, 8);
  return doc;
}

describe('Studio -> Tiled Export Integration', () => {
  it('renders every representative layer type through the shared renderDocument pipeline with zero preview chrome bleed', async () => {
    const doc = buildRepresentativeDoc();
    const fakeImage = { width: 1000, height: 596 } as unknown as CanvasImageSource;
    const assets = { asset_capture_1: fakeImage };

    // 1. Preview pass (guides enabled)
    const preview = createCanvasSpy(1200, 800);
    const previewRes = renderDocument(preview.ctx, doc, assets, {
      includeGuides: true,
      includeCheckerboard: true,
    });
    expect(previewRes.drawnLayers).toBe(7);

    // 2. Full export pass (guides & checkerboard MUST be false)
    const exportSpy = createCanvasSpy(1200, 800);
    const exportRes = renderDocument(exportSpy.ctx, doc, assets, {
      includeGuides: false,
      includeCheckerboard: false,
    });
    expect(exportRes.drawnLayers).toBe(7);

    // Guides emit dashed lines in preview but NOT in export
    const previewDashCalls = preview.calls.filter((c) => c.op === 'setLineDash');
    const exportDashCalls = exportSpy.calls.filter((c) => c.op === 'setLineDash');
    expect(previewDashCalls.length).toBeGreaterThan(exportDashCalls.length);

    // Image, text, step badge, and callout all actually painted
    expect(exportSpy.calls.some((c) => c.op === 'drawImage' && c.args[0] === fakeImage)).toBe(true);
    expect(
      exportSpy.calls.some((c) => c.op === 'fillText' && String(c.args[0]).includes('Ship Faster')),
    ).toBe(true);
    expect(exportSpy.calls.some((c) => c.op === 'fillText' && c.args[0] === '1')).toBe(true);
    expect(
      exportSpy.calls.some(
        (c) => c.op === 'fillText' && String(c.args[0]).includes('Private area'),
      ),
    ).toBe(true);

    // 3. Tiled export divides canvas into bounded tiles covering exact dimensions
    const renderedTiles: Array<{ x: number; y: number; width: number; height: number }> = [];
    const tileFactory: CanvasFactory = (w, h) => createCanvasSpy(w, h).canvas;

    const dims = resolveExportDimensions(doc, { scale: 2 });
    expect(dims).toEqual({ outputWidth: 2400, outputHeight: 1600, zoom: 2 });

    const tileMeta = await renderDocumentByTiles(
      doc,
      assets,
      { scale: 2, forceTiling: true, maxTileSize: 1024, canvasFactory: tileFactory },
      (tile) => {
        renderedTiles.push({ x: tile.x, y: tile.y, width: tile.width, height: tile.height });
      },
    );

    expect(tileMeta.usedTiling).toBe(true);
    expect(tileMeta.totalTiles).toBe(6); // 3x2 grid at 1024 max tile for 2400x1600
    const area = renderedTiles.reduce((sum, t) => sum + t.width * t.height, 0);
    expect(area).toBe(2400 * 1600);
  });

  it('preserves full transparency option without checkerboard on lossless transparent documents', () => {
    const doc = createStudioDocument({
      id: 'doc_alpha',
      width: 400,
      height: 300,
      background: { type: 'transparent' },
    });

    const preview = createCanvasSpy(400, 300);
    renderDocument(preview.ctx, doc, {}, { includeCheckerboard: true });
    const previewFills = preview.calls.filter((c) => c.op === 'fillRect').length;

    const exported = createCanvasSpy(400, 300);
    renderDocument(exported.ctx, doc, {}, { includeCheckerboard: false });
    const exportFills = exported.calls.filter((c) => c.op === 'fillRect').length;

    expect(previewFills).toBeGreaterThan(0);
    expect(exportFills).toBe(0);
  });
});
