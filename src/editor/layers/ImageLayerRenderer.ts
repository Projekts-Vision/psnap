import type { ImageFilters, ImageLayer } from '@/domain/documents';
import {
  type CanvasContext2D,
  type Point2D,
  applyLayerTransform,
  clampOpacity,
  pointInRect,
  traceRoundedRect,
  traceSquircleRect,
  worldToLocal,
} from './geometry';
import {
  type AssetRegistry,
  applyShadowStyle,
  clearShadow,
  createScratchCanvas,
  getScratchContext,
  getSourceSize,
  lookupAsset,
  setCanvasFilter,
} from './types';

function buildFilterString(filters: ImageFilters | undefined): string {
  if (!filters) return 'none';
  const parts: string[] = [];
  if (filters.brightness !== undefined && filters.brightness !== 1) {
    parts.push(`brightness(${filters.brightness})`);
  }
  if (filters.contrast !== undefined && filters.contrast !== 1) {
    parts.push(`contrast(${filters.contrast})`);
  }
  if (filters.saturation !== undefined && filters.saturation !== 1) {
    parts.push(`saturate(${filters.saturation})`);
  }
  if (filters.blur !== undefined && filters.blur > 0) {
    parts.push(`blur(${filters.blur}px)`);
  }
  return parts.length > 0 ? parts.join(' ') : 'none';
}

function traceMaskPath(
  ctx: CanvasContext2D,
  width: number,
  height: number,
  radius: number,
  useSquircle: boolean,
): void {
  if (useSquircle) {
    traceSquircleRect(ctx, 0, 0, width, height, radius);
  } else {
    traceRoundedRect(ctx, 0, 0, width, height, radius);
  }
}

function drawFittedImage(
  ctx: CanvasContext2D,
  layer: ImageLayer,
  source: CanvasImageSource,
  width: number,
  height: number,
): void {
  const srcSize = getSourceSize(source);
  const crop = layer.crop;
  const sx = crop ? Math.max(0, crop.x) : 0;
  const sy = crop ? Math.max(0, crop.y) : 0;
  const sw = crop
    ? Math.max(1, Math.min(crop.width, Math.max(1, srcSize.width - sx)))
    : srcSize.width;
  const sh = crop
    ? Math.max(1, Math.min(crop.height, Math.max(1, srcSize.height - sy)))
    : srcSize.height;

  const filterStr = buildFilterString(layer.filters);
  if (filterStr !== 'none') {
    setCanvasFilter(ctx, filterStr);
  }

  ctx.imageSmoothingEnabled = true;
  if ('imageSmoothingQuality' in ctx) {
    ctx.imageSmoothingQuality = 'high';
  }

  if (sw > 0 && sh > 0) {
    if (layer.fit === 'fill') {
      ctx.drawImage(source, sx, sy, sw, sh, 0, 0, width, height);
    } else {
      const scale =
        layer.fit === 'cover'
          ? Math.max(width / sw, height / sh)
          : Math.min(width / sw, height / sh);
      const dw = sw * scale;
      const dh = sh * scale;
      const dx = (width - dw) / 2;
      const dy = (height - dh) / 2;
      ctx.drawImage(source, sx, sy, sw, sh, dx, dy, dw, dh);
    }
  }
}

/** Renders a high-DPI image layer with crop rectangle, rounded/squircle clip, border, shadow, and filters. */
export function renderImageLayer(
  ctx: CanvasContext2D,
  layer: ImageLayer,
  assets: AssetRegistry,
): void {
  if (!layer.visible) return;
  const { width, height } = layer.transform;
  if (width <= 0 || height <= 0) return;

  const source = lookupAsset(assets, layer.assetId);
  const radius = layer.borderRadius ?? 0;
  const useSquircle = layer.metadata?.maskShape === 'squircle';
  const hasShadow = Boolean(
    layer.shadow &&
    (layer.shadow.blur > 0 || layer.shadow.offsetX !== 0 || layer.shadow.offsetY !== 0),
  );

  ctx.save();
  applyLayerTransform(ctx, layer.transform);
  ctx.globalAlpha *= clampOpacity(layer.opacity);

  if (source) {
    if (hasShadow && radius > 0) {
      // Composite rounded clip onto a scratch canvas so drop shadow follows the alpha silhouette
      // with zero black fill behind transparent PNGs, contain letterboxes, or opacity < 1.
      const maxScratch = 2048;
      const largest = Math.max(width, height, 1);
      const sScale = largest > maxScratch ? maxScratch / largest : 1;
      const scratch = createScratchCanvas(width * sScale, height * sScale);
      const sctx = scratch ? getScratchContext(scratch) : null;
      if (scratch && sctx) {
        try {
          sctx.save();
          sctx.scale(sScale, sScale);
          traceMaskPath(sctx, width, height, radius, useSquircle);
          sctx.clip();
          drawFittedImage(sctx, layer, source, width, height);
          sctx.restore();

          ctx.save();
          applyShadowStyle(ctx, layer.shadow);
          ctx.drawImage(scratch, 0, 0, scratch.width, scratch.height, 0, 0, width, height);
          clearShadow(ctx);
          ctx.restore();
        } finally {
          scratch.width = 0;
          scratch.height = 0;
        }
      } else {
        ctx.save();
        traceMaskPath(ctx, width, height, radius, useSquircle);
        ctx.clip();
        drawFittedImage(ctx, layer, source, width, height);
        ctx.restore();
      }
    } else if (hasShadow) {
      ctx.save();
      applyShadowStyle(ctx, layer.shadow);
      drawFittedImage(ctx, layer, source, width, height);
      clearShadow(ctx);
      ctx.restore();
    } else {
      ctx.save();
      traceMaskPath(ctx, width, height, radius, useSquircle);
      ctx.clip();
      drawFittedImage(ctx, layer, source, width, height);
      ctx.restore();
    }
  } else {
    ctx.save();
    traceMaskPath(ctx, width, height, radius, useSquircle);
    ctx.clip();
    // Missing asset placeholder (clean monochrome outline, never fake data)
    ctx.fillStyle = '#13131b';
    ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = 'rgba(185, 166, 255, 0.35)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(width, height);
    ctx.moveTo(width, 0);
    ctx.lineTo(0, height);
    ctx.stroke();
    ctx.restore();
  }

  if (layer.border && layer.border.width > 0) {
    traceMaskPath(ctx, width, height, radius, useSquircle);
    ctx.strokeStyle = layer.border.color;
    ctx.lineWidth = layer.border.width;
    if (layer.border.dash) ctx.setLineDash(layer.border.dash);
    ctx.stroke();
  }

  ctx.restore();
}

export function hitTestImageLayer(point: Point2D, layer: ImageLayer): boolean {
  if (!layer.visible) return false;
  const local = worldToLocal(point, layer.transform);
  return pointInRect(local, {
    x: 0,
    y: 0,
    width: layer.transform.width,
    height: layer.transform.height,
  });
}
