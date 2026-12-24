import type { RedactionLayer } from '@/domain/documents';
import {
  type CanvasContext2D,
  type LayerTransform2D,
  type Point2D,
  type Rect2D,
  applyLayerTransform,
  clampOpacity,
  degreesToRadians,
  getAxisAlignedBounds,
  pointInRect,
  traceRoundedRect,
  worldToLocal,
} from './geometry';
import {
  type LayerRenderContext,
  createScratchCanvas,
  getScratchContext,
  getSourceSize,
  setCanvasFilter,
} from './types';

function invertLayerTransform(ctx: CanvasContext2D, t: LayerTransform2D): void {
  const sx = t.scaleX === 0 ? 1e-6 : t.scaleX;
  const sy = t.scaleY === 0 ? 1e-6 : t.scaleY;
  const cx = t.x + (t.width * t.scaleX) / 2;
  const cy = t.y + (t.height * t.scaleY) / 2;
  ctx.translate(t.width / 2, t.height / 2);
  if (sx !== 1 || sy !== 1) ctx.scale(1 / sx, 1 / sy);
  if (t.rotation !== 0) ctx.rotate(-degreesToRadians(t.rotation));
  ctx.translate(-cx, -cy);
}

/**
 * Computes clamped source/destination crop rects for sampling the backdrop canvas,
 * preserving pixel-exact alignment when expanded regions cross canvas edges.
 */
function computeBackdropCrop(
  docRect: Rect2D,
  docW: number,
  docH: number,
  bSize: { width: number; height: number },
  expandPx: number,
): {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  dx: number;
  dy: number;
  dw: number;
  dh: number;
} {
  const scaleX = bSize.width / Math.max(1, docW);
  const scaleY = bSize.height / Math.max(1, docH);

  const rawX = docRect.x - expandPx;
  const rawY = docRect.y - expandPx;
  const rawRight = docRect.x + docRect.width + expandPx;
  const rawBottom = docRect.y + docRect.height + expandPx;

  const clampedX = Math.max(0, rawX);
  const clampedY = Math.max(0, rawY);
  const clampedRight = Math.min(docW, rawRight);
  const clampedBottom = Math.min(docH, rawBottom);

  const dw = Math.max(1, clampedRight - clampedX);
  const dh = Math.max(1, clampedBottom - clampedY);
  return {
    sx: clampedX * scaleX,
    sy: clampedY * scaleY,
    sw: Math.max(1, dw * scaleX),
    sh: Math.max(1, dh * scaleY),
    dx: clampedX,
    dy: clampedY,
    dw,
    dh,
  };
}

/**
 * Renders a redaction region.
 * - `mask`: opaque solid flat fill with zero alpha bleed (the only secure redaction mode).
 * - `blur`: visual Gaussian blur effect (clipped to region). Not cryptographically irreversible.
 * - `pixelate`: visual nearest-neighbor block mosaic effect. Not cryptographically irreversible.
 */
export function renderRedactionLayer(
  ctx: CanvasContext2D,
  layer: RedactionLayer,
  renderCtx: LayerRenderContext,
): void {
  if (!layer.visible) return;
  const { width, height } = layer.transform;
  if (width <= 0 || height <= 0) return;

  const radius = layer.borderRadius ?? 0;

  ctx.save();
  applyLayerTransform(ctx, layer.transform);

  if (layer.mode === 'mask') {
    // Force full opacity for opaque security masks so zero underlying pixels bleed through
    ctx.globalAlpha = 1;
    traceRoundedRect(ctx, 0, 0, width, height, radius);
    ctx.fillStyle = layer.color ?? '#050507';
    ctx.fill();
    ctx.restore();
    return;
  }

  ctx.globalAlpha *= clampOpacity(layer.opacity);
  traceRoundedRect(ctx, 0, 0, width, height, radius);
  ctx.clip();

  const intensity = Math.max(
    2,
    Math.min(100, layer.intensity ?? (layer.mode === 'blur' ? 14 : 12)),
  );
  const backdrop = renderCtx.backdropCanvas;
  const docW = Math.max(1, renderCtx.doc.canvas.width);
  const docH = Math.max(1, renderCtx.doc.canvas.height);
  const aabb = getAxisAlignedBounds(layer.transform);

  if (layer.mode === 'blur') {
    if (backdrop) {
      const bSize = getSourceSize(backdrop);
      const crop = computeBackdropCrop(aabb, docW, docH, bSize, intensity * 2);
      ctx.save();
      invertLayerTransform(ctx, layer.transform);
      setCanvasFilter(ctx, `blur(${intensity}px)`);
      ctx.drawImage(
        backdrop,
        crop.sx,
        crop.sy,
        crop.sw,
        crop.sh,
        crop.dx,
        crop.dy,
        crop.dw,
        crop.dh,
      );
      setCanvasFilter(ctx, 'none');
      ctx.restore();
    } else {
      // Visual-only fallback tint when no backdrop raster is available (e.g. headless stub)
      ctx.fillStyle = 'rgba(20, 20, 30, 0.85)';
      ctx.fillRect(0, 0, width, height);
    }
  } else {
    // Pixelate: nearest-neighbor downsample to tiny scratch canvas and upscale crisp blocks
    const blockSize = Math.max(4, Math.round(intensity));
    const smallW = Math.max(1, Math.ceil(aabb.width / blockSize));
    const smallH = Math.max(1, Math.ceil(aabb.height / blockSize));
    const scratch = backdrop ? createScratchCanvas(smallW, smallH) : null;
    const sctx = scratch ? getScratchContext(scratch) : null;

    if (backdrop && scratch && sctx) {
      try {
        const bSize = getSourceSize(backdrop);
        const crop = computeBackdropCrop(aabb, docW, docH, bSize, 0);
        // Map clamped doc crop into proportional scratch sub-rect so edge-overflowing boxes never stretch
        const destX = ((crop.dx - aabb.x) / Math.max(1, aabb.width)) * smallW;
        const destY = ((crop.dy - aabb.y) / Math.max(1, aabb.height)) * smallH;
        const destW = (crop.dw / Math.max(1, aabb.width)) * smallW;
        const destH = (crop.dh / Math.max(1, aabb.height)) * smallH;
        sctx.drawImage(backdrop, crop.sx, crop.sy, crop.sw, crop.sh, destX, destY, destW, destH);
        ctx.save();
        invertLayerTransform(ctx, layer.transform);
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(scratch, 0, 0, smallW, smallH, aabb.x, aabb.y, aabb.width, aabb.height);
        ctx.restore();
      } finally {
        scratch.width = 0;
        scratch.height = 0;
      }
    } else {
      // Deterministic mosaic checkerboard fallback
      const cols = Math.ceil(width / blockSize);
      const rows = Math.ceil(height / blockSize);
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const shade = ((r * 37 + c * 17) % 5) * 10 + 28;
          ctx.fillStyle = `rgb(${shade}, ${shade}, ${shade + 8})`;
          ctx.fillRect(c * blockSize, r * blockSize, blockSize, blockSize);
        }
      }
    }
  }

  ctx.restore();
}

export function hitTestRedactionLayer(point: Point2D, layer: RedactionLayer): boolean {
  if (!layer.visible) return false;
  const local = worldToLocal(point, layer.transform);
  return pointInRect(local, {
    x: 0,
    y: 0,
    width: layer.transform.width,
    height: layer.transform.height,
  });
}
