import type { StudioDocument, StudioLayer } from '@/domain/documents';
import {
  type CanvasContext2D,
  type Rect2D,
  getInsetRect,
  renderAnnotationLayer,
  renderBackground,
  renderFrameLayer,
  renderGroupLayer,
  renderImageLayer,
  renderRedactionLayer,
  renderShapeLayer,
  renderTextLayer,
  traceRoundedRect,
  type AssetRegistry,
  type LayerRenderContext,
  createScratchCanvas,
  getScratchContext,
} from '@/editor/layers';

export interface ViewportTransform {
  panX: number;
  panY: number;
  zoom: number;
}

export interface RenderDocumentOptions {
  /** Pan/zoom viewport transform in screen pixels. Defaults to identity (0, 0, 1). */
  viewport?: ViewportTransform;
  /** Document-space tile rectangle for bounded 4K+/8K tiled exports. When set, origin translates to (-tileRect.x, -tileRect.y). */
  tileRect?: Rect2D;
  /** Bundled texture assets keyed by textureId (optional; falls back to `assets`). */
  textures?: AssetRegistry;
  /** Draw preview-only alpha checkerboard behind transparent backgrounds. Must be false for export. */
  includeCheckerboard?: boolean;
  /** Draw document-space user guides. Must be false for export. */
  includeGuides?: boolean;
  /** Optional subtle drop shadow behind the document canvas artboard in Studio preview. */
  includeCanvasShadow?: boolean;
  /** Guide line accent color in preview mode. */
  guideColor?: string;
}

export interface RenderDocumentResult {
  drawnLayers: number;
  tileRect?: Rect2D;
}

/**
 * Computes the safe outer pixel bleed margin needed so Skia/Canvas2D Gaussian drop shadows
 * never clip at tile boundaries during tiled exports.
 */
export function getDocumentShadowBleed(doc: StudioDocument, zoom = 1): number {
  const scale = Math.max(0.01, zoom);
  let maxExtent = 0;

  for (const layer of doc.layers) {
    if (!layer.visible) continue;
    if (layer.shadow) {
      const extent =
        layer.shadow.blur * 1.5 +
        Math.max(Math.abs(layer.shadow.offsetX), Math.abs(layer.shadow.offsetY)) +
        Math.max(0, layer.shadow.spread);
      if (extent > maxExtent) maxExtent = extent;
    } else if (layer.type === 'frame' && layer.frameKind !== 'none') {
      // Matches FrameRenderer procedural default elevation shadow (blur: 32, offsetY: 18)
      const defaultExtent = 32 * 1.5 + 18;
      if (defaultExtent > maxExtent) maxExtent = defaultExtent;
    } else if (layer.type === 'annotation' && layer.kind === 'magnifier') {
      // Matches AnnotationLayerRenderer magnifier rim shadow (blur: 18, offsetY: 8)
      const magExtent = 18 * 1.5 + 8;
      if (magExtent > maxExtent) maxExtent = magExtent;
    }
  }

  return maxExtent > 0 ? Math.ceil((maxExtent + 4) * scale) : 0;
}

function collectGroupedChildIds(doc: StudioDocument): Set<string> {
  const childIds = new Set<string>();
  for (const layer of doc.layers) {
    if (layer.type === 'group') {
      for (const id of layer.childIds) {
        childIds.add(id);
      }
    }
  }
  return childIds;
}

function documentNeedsBackdrop(doc: StudioDocument): boolean {
  return doc.layers.some(
    (l) =>
      l.visible &&
      ((l.type === 'annotation' && l.kind === 'magnifier') ||
        (l.type === 'redaction' && (l.mode === 'blur' || l.mode === 'pixelate'))),
  );
}

function drawSingleLayer(layer: StudioLayer, renderCtx: LayerRenderContext): void {
  const { ctx } = renderCtx;
  switch (layer.type) {
    case 'image':
      renderImageLayer(ctx, layer, renderCtx.assets);
      break;
    case 'text':
      renderTextLayer(ctx, layer);
      break;
    case 'shape':
      renderShapeLayer(ctx, layer);
      break;
    case 'annotation':
      renderAnnotationLayer(ctx, layer, renderCtx);
      break;
    case 'frame':
      renderFrameLayer(ctx, layer);
      break;
    case 'redaction':
      renderRedactionLayer(ctx, layer, renderCtx);
      break;
    case 'group':
      renderGroupLayer(ctx, layer, renderCtx, drawSingleLayer);
      break;
  }
}

function drawDocumentGuides(ctx: CanvasContext2D, doc: StudioDocument, guideColor: string): void {
  const guides = doc.canvas.guides;
  if (!guides || guides.length === 0) return;

  ctx.save();
  ctx.strokeStyle = guideColor;
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 4]);
  for (const guide of guides) {
    ctx.beginPath();
    if (guide.axis === 'x') {
      ctx.moveTo(guide.position, 0);
      ctx.lineTo(guide.position, doc.canvas.height);
    } else {
      ctx.moveTo(0, guide.position);
      ctx.lineTo(doc.canvas.width, guide.position);
    }
    ctx.stroke();
  }
  ctx.restore();
}

function containsRedaction(
  layer: StudioLayer,
  layerById: Map<string, StudioLayer>,
  visited = new Set<string>(),
): boolean {
  if (layer.type === 'redaction') return true;
  if (layer.type !== 'group' || visited.has(layer.id)) return false;
  visited.add(layer.id);
  for (const childId of layer.childIds) {
    const child = layerById.get(childId);
    if (child && containsRedaction(child, layerById, visited)) {
      visited.delete(layer.id);
      return true;
    }
  }
  visited.delete(layer.id);
  return false;
}

/**
 * Renders the document interior (background + all visible layers) into a context
 * already transformed into document coordinates (0..width, 0..height).
 */
function renderDocumentContent(
  ctx: CanvasContext2D,
  doc: StudioDocument,
  assets: AssetRegistry,
  options: RenderDocumentOptions,
): number {
  const { width, height, padding } = doc.canvas;
  const includeCheckerboard = options.includeCheckerboard ?? false;
  const groupedChildIds = collectGroupedChildIds(doc);
  const topLevelLayers = doc.layers.filter((layer) => !groupedChildIds.has(layer.id));
  const layerById = new Map<string, StudioLayer>();
  for (const l of doc.layers) layerById.set(l.id, l);

  renderBackground(ctx, doc.canvas.background, width, height, {
    includeCheckerboard,
    assets,
    textures: options.textures,
  });

  const hasPadding = Boolean(
    padding && (padding.top > 0 || padding.right > 0 || padding.bottom > 0 || padding.left > 0),
  );
  const inset = hasPadding ? getInsetRect(width, height, padding) : null;
  const insetScale =
    inset && inset.width > 0 && inset.height > 0 && width > 0 && height > 0
      ? Math.min(inset.width / width, inset.height / height)
      : 1;
  const insetOffsetX = inset ? inset.x + (inset.width - width * insetScale) / 2 : 0;
  const insetOffsetY = inset ? inset.y + (inset.height - height * insetScale) / 2 : 0;

  // Only allocate a backdrop snapshot if a visible magnifier/blur/pixelate layer requires sampling
  let backdropCanvas: (HTMLCanvasElement | OffscreenCanvas) | null = null;
  let backdropCtx: CanvasContext2D | null = null;
  const needsBackdrop = documentNeedsBackdrop(doc);

  // Cap scratch backdrop resolution to keep 4K/8K preview memory bounded
  const maxBackdropSide = 2048;
  let backdropScale = 1;
  let drawn = 0;

  try {
    if (needsBackdrop) {
      const largest = Math.max(width, height, 1);
      backdropScale = largest > maxBackdropSide ? maxBackdropSide / largest : 1;
      backdropCanvas = createScratchCanvas(width * backdropScale, height * backdropScale);
      backdropCtx = backdropCanvas ? getScratchContext(backdropCanvas) : null;
      if (backdropCtx) {
        backdropCtx.save();
        backdropCtx.scale(backdropScale, backdropScale);
        renderBackground(backdropCtx, doc.canvas.background, width, height, {
          includeCheckerboard: false,
          assets,
          textures: options.textures,
        });
        backdropCtx.restore();
      }
    }

    ctx.save();
    if (inset) {
      ctx.translate(insetOffsetX, insetOffsetY);
      ctx.scale(insetScale, insetScale);
    }

    const renderCtx: LayerRenderContext = {
      ctx,
      doc,
      assets,
      textures: options.textures,
      backdropCanvas,
      renderScale: (options.viewport?.zoom ?? 1) * insetScale,
      isPreview: includeCheckerboard || Boolean(options.includeGuides),
      tileRect: options.tileRect,
      visited: new Set<string>(),
    };

    for (const layer of topLevelLayers) {
      if (!layer.visible) continue;
      drawSingleLayer(layer, renderCtx);
      drawn += 1;

      // Keep backdrop snapshot synced in layer-space (un-padded) so blur/pixelate/magnifier align
      // with layer.transform even when doc.canvas.padding > 0. Skip groups containing redactions.
      if (backdropCtx && !containsRedaction(layer, layerById)) {
        backdropCtx.save();
        backdropCtx.scale(backdropScale, backdropScale);
        const syncCtx: LayerRenderContext = {
          ...renderCtx,
          ctx: backdropCtx,
          backdropCanvas: null,
          visited: new Set<string>(),
        };
        drawSingleLayer(layer, syncCtx);
        backdropCtx.restore();
      }
    }

    if (options.includeGuides) {
      drawDocumentGuides(ctx, doc, options.guideColor ?? 'rgba(185, 166, 255, 0.72)');
    }
    ctx.restore();
  } finally {
    if (backdropCanvas) {
      backdropCanvas.width = 0;
      backdropCanvas.height = 0;
      backdropCanvas = null;
      backdropCtx = null;
    }
  }

  return drawn;
}

/**
 * Unified pure Canvas2D / OffscreenCanvas scene renderer.
 * ONE pipeline drives both the interactive 60 FPS Studio preview AND headless tiled exports,
 * guaranteeing zero preview-vs-export drift.
 */
export function renderDocument(
  ctx: CanvasContext2D,
  doc: StudioDocument,
  assets: AssetRegistry = {},
  options: RenderDocumentOptions = {},
): RenderDocumentResult {
  const { width, height, borderRadius } = doc.canvas;
  const vp = options.viewport ?? { panX: 0, panY: 0, zoom: 1 };
  const tile = options.tileRect;

  ctx.save();

  if (tile) {
    ctx.beginPath();
    ctx.rect(0, 0, tile.width * vp.zoom, tile.height * vp.zoom);
    ctx.clip();
    ctx.translate(vp.panX, vp.panY);
    ctx.scale(vp.zoom, vp.zoom);
    ctx.translate(-tile.x, -tile.y);
  } else {
    ctx.translate(vp.panX, vp.panY);
    ctx.scale(vp.zoom, vp.zoom);
  }

  if (options.includeCanvasShadow) {
    // Shift caster shape off-canvas so only the drop shadow renders (zero dark corner halo on light canvases)
    const offscreenShift = Math.max(width, height) * 4 + 10000;
    const matrix = typeof ctx.getTransform === 'function' ? ctx.getTransform() : null;
    const deviceScaleX = matrix ? Math.hypot(matrix.a, matrix.b) : vp.zoom;
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
    ctx.shadowBlur = 42;
    ctx.shadowOffsetX = offscreenShift * deviceScaleX;
    ctx.shadowOffsetY = 20;
    traceRoundedRect(ctx, -offscreenShift, 0, width, height, borderRadius ?? 0);
    ctx.fillStyle = '#000000';
    ctx.fill();
    ctx.restore();
  }

  // Clip content strictly to canvas artboard bounds & optional canvas corner radius
  traceRoundedRect(ctx, 0, 0, width, height, borderRadius ?? 0);
  ctx.clip();

  const drawnLayers = renderDocumentContent(ctx, doc, assets, options);

  ctx.restore();
  return { drawnLayers, tileRect: tile };
}
