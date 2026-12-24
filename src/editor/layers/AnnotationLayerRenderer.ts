import type { AnnotationLayer, ImageLayer, StrokeStyle } from '@/domain/documents';
import {
  type CanvasContext2D,
  type Point2D,
  applyLayerTransform,
  clampOpacity,
  pointInRect,
  pointToSegmentDistance,
  traceRoundedRect,
  worldToLocal,
} from './geometry';
import {
  type LayerRenderContext,
  applyShadowStyle,
  clearShadow,
  getSourceSize,
  lookupAsset,
} from './types';

function applyStroke(ctx: CanvasContext2D, stroke: StrokeStyle): void {
  ctx.strokeStyle = stroke.color;
  ctx.lineWidth = Math.max(0.5, stroke.width);
  ctx.lineCap = stroke.lineCap ?? 'round';
  ctx.lineJoin = stroke.lineJoin ?? 'round';
  ctx.setLineDash(stroke.dash ?? []);
}

function drawArrowHead(
  ctx: CanvasContext2D,
  tip: Point2D,
  angle: number,
  stroke: StrokeStyle,
  headStyle: AnnotationLayer['arrowHead'] = 'triangle',
): void {
  if (headStyle === 'none') return;
  const size = Math.max(10, stroke.width * 3.8);
  ctx.save();
  ctx.setLineDash([]);
  ctx.fillStyle = stroke.color;
  ctx.strokeStyle = stroke.color;
  ctx.lineWidth = Math.max(1.5, stroke.width);

  if (headStyle === 'dot') {
    ctx.beginPath();
    ctx.arc(tip.x, tip.y, size * 0.35, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  const spread = Math.PI / 6;
  const x1 = tip.x - size * Math.cos(angle - spread);
  const y1 = tip.y - size * Math.sin(angle - spread);
  const x2 = tip.x - size * Math.cos(angle + spread);
  const y2 = tip.y - size * Math.sin(angle + spread);

  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(tip.x, tip.y);
  ctx.lineTo(x2, y2);
  if (headStyle === 'open') {
    ctx.stroke();
  } else {
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

function traceSmoothFreehand(ctx: CanvasContext2D, points: readonly Point2D[]): void {
  if (points.length === 0) return;
  if (points.length === 1) {
    // Sub-pixel segment with round lineCap draws a solid dot of exact stroke.width diameter
    ctx.beginPath();
    ctx.moveTo(points[0]!.x, points[0]!.y);
    ctx.lineTo(points[0]!.x + 0.01, points[0]!.y);
    return;
  }
  ctx.beginPath();
  ctx.moveTo(points[0]!.x, points[0]!.y);
  for (let i = 1; i < points.length - 1; i++) {
    const curr = points[i]!;
    const next = points[i + 1]!;
    ctx.quadraticCurveTo(curr.x, curr.y, (curr.x + next.x) / 2, (curr.y + next.y) / 2);
  }
  const last = points[points.length - 1]!;
  ctx.lineTo(last.x, last.y);
}

function renderMagnifier(
  ctx: CanvasContext2D,
  layer: AnnotationLayer,
  renderCtx: LayerRenderContext,
): void {
  const { width, height } = layer.transform;
  const cx = width / 2;
  const cy = height / 2;
  const radius = Math.max(8, Math.min(width, height) / 2);
  const zoom = Math.max(1.2, Math.min(8, layer.magnification ?? 2));

  // World-space center of the magnifier lens (or explicit sourceRect center)
  const srcRect = layer.sourceRect ?? {
    x: layer.transform.x + width / 2 - width / (2 * zoom),
    y: layer.transform.y + height / 2 - height / (2 * zoom),
    width: width / zoom,
    height: height / zoom,
  };

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 8;
  ctx.fillStyle = '#0c0c11';
  ctx.fill();
  ctx.restore();

  ctx.clip();

  let sampled = false;
  if (renderCtx.backdropCanvas) {
    const bSize = getSourceSize(renderCtx.backdropCanvas);
    if (bSize.width > 0 && bSize.height > 0) {
      const scaleX = bSize.width / Math.max(1, renderCtx.doc.canvas.width);
      const scaleY = bSize.height / Math.max(1, renderCtx.doc.canvas.height);
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(
        renderCtx.backdropCanvas,
        srcRect.x * scaleX,
        srcRect.y * scaleY,
        Math.max(1, srcRect.width * scaleX),
        Math.max(1, srcRect.height * scaleY),
        0,
        0,
        width,
        height,
      );
      sampled = true;
    }
  }

  if (!sampled) {
    // Fall back to sampling the topmost underlying visible ImageLayer directly
    const imageLayers = renderCtx.doc.layers.filter(
      (l): l is ImageLayer => l.type === 'image' && l.visible,
    );
    const sampleCx = srcRect.x + srcRect.width / 2;
    const sampleCy = srcRect.y + srcRect.height / 2;
    for (let i = imageLayers.length - 1; i >= 0; i--) {
      const imgLayer = imageLayers[i]!;
      const lt = imgLayer.transform;
      if (
        sampleCx >= lt.x &&
        sampleCx <= lt.x + lt.width &&
        sampleCy >= lt.y &&
        sampleCy <= lt.y + lt.height
      ) {
        const asset = lookupAsset(renderCtx.assets, imgLayer.assetId);
        if (asset) {
          const as = getSourceSize(asset);
          if (as.width > 0 && as.height > 0) {
            const crop = imgLayer.crop ?? { x: 0, y: 0, width: as.width, height: as.height };
            const u = (srcRect.x - lt.x) / Math.max(1, lt.width);
            const v = (srcRect.y - lt.y) / Math.max(1, lt.height);
            const uw = srcRect.width / Math.max(1, lt.width);
            const vh = srcRect.height / Math.max(1, lt.height);
            ctx.drawImage(
              asset,
              crop.x + u * crop.width,
              crop.y + v * crop.height,
              Math.max(1, uw * crop.width),
              Math.max(1, vh * crop.height),
              0,
              0,
              width,
              height,
            );
            sampled = true;
            break;
          }
        }
      }
    }
  }

  if (!sampled) {
    ctx.fillStyle = '#13131b';
    ctx.fillRect(0, 0, width, height);
  }

  // Subtle magnification badge inside lower rim
  const badgeText = `${zoom.toFixed(zoom % 1 === 0 ? 0 : 1)}x`;
  ctx.font = '600 11px Outfit, system-ui, sans-serif';
  const tw = ctx.measureText(badgeText).width + 12;
  traceRoundedRect(ctx, cx - tw / 2, height - 26, tw, 18, 9);
  ctx.fillStyle = 'rgba(5, 5, 7, 0.78)';
  ctx.fill();
  ctx.fillStyle = '#F4F4F8';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(badgeText, cx, height - 17);

  ctx.restore();

  // Crisp outer ring
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  applyStroke(ctx, layer.stroke);
  ctx.stroke();
}

function renderMeasurement(ctx: CanvasContext2D, layer: AnnotationLayer): void {
  const { width, height } = layer.transform;
  const start = layer.points?.[0] ?? { x: 0, y: height / 2 };
  const end = layer.points?.[1] ?? { x: width, y: height / 2 };
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const len = Math.hypot(dx, dy);
  const angle = Math.atan2(dy, dx);
  const tickHalf = 7;
  const nx = -Math.sin(angle) * tickHalf;
  const ny = Math.cos(angle) * tickHalf;

  applyStroke(ctx, layer.stroke);
  ctx.beginPath();
  ctx.moveTo(start.x, start.y);
  ctx.lineTo(end.x, end.y);
  ctx.moveTo(start.x - nx, start.y - ny);
  ctx.lineTo(start.x + nx, start.y + ny);
  ctx.moveTo(end.x - nx, end.y - ny);
  ctx.lineTo(end.x + nx, end.y + ny);
  ctx.stroke();

  const label = layer.measurementLabel ?? `${Math.round(len)} px`;
  const fontSize = layer.fontSize ?? 12;
  const fontFamily = layer.fontFamily ?? 'ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.setLineDash([]);
  ctx.font = `600 ${fontSize}px ${fontFamily}`;
  const pillW = ctx.measureText(label).width + 12;
  const pillH = fontSize + 8;
  const mx = (start.x + end.x) / 2;
  const my = (start.y + end.y) / 2;

  traceRoundedRect(ctx, mx - pillW / 2, my - pillH / 2, pillW, pillH, 5);
  ctx.fillStyle = layer.fill ?? '#0c0c11';
  ctx.fill();
  ctx.strokeStyle = layer.stroke.color;
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.fillStyle = layer.textColor ?? '#F4F4F8';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, mx, my + 0.5);
}

/** Renders any of the 12 P-Snap annotation types in document coordinates. */
export function renderAnnotationLayer(
  ctx: CanvasContext2D,
  layer: AnnotationLayer,
  renderCtx: LayerRenderContext,
): void {
  if (!layer.visible) return;
  const { width, height } = layer.transform;
  const fontSize = layer.fontSize ?? 14;
  const fontFamily = layer.fontFamily ?? 'Outfit, system-ui, -apple-system, sans-serif';

  ctx.save();
  applyLayerTransform(ctx, layer.transform);
  ctx.globalAlpha *= clampOpacity(layer.opacity);

  if (layer.shadow) {
    applyShadowStyle(ctx, layer.shadow);
  }

  switch (layer.kind) {
    case 'freehand': {
      const pts = layer.points ?? [];
      if (pts.length > 0) {
        traceSmoothFreehand(ctx, pts);
        applyStroke(ctx, layer.stroke);
        ctx.stroke();
      }
      break;
    }
    case 'line': {
      const a = layer.points?.[0] ?? { x: 0, y: height };
      const b = layer.points?.[1] ?? { x: width, y: 0 };
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      applyStroke(ctx, layer.stroke);
      ctx.stroke();
      break;
    }
    case 'arrow': {
      const a = layer.points?.[0] ?? { x: 0, y: height / 2 };
      const b = layer.points?.[1] ?? { x: width, y: height / 2 };
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      applyStroke(ctx, layer.stroke);
      ctx.stroke();
      clearShadow(ctx);
      drawArrowHead(
        ctx,
        b,
        Math.atan2(b.y - a.y, b.x - a.x),
        layer.stroke,
        layer.arrowHead ?? 'triangle',
      );
      break;
    }
    case 'curved-arrow': {
      const a = layer.points?.[0] ?? { x: 0, y: height };
      const b = layer.points?.[1] ?? { x: width, y: 0 };
      const cp = layer.controlPoints?.[0] ?? {
        x: (a.x + b.x) / 2,
        y: Math.min(a.y, b.y) - Math.max(24, height * 0.25),
      };
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.quadraticCurveTo(cp.x, cp.y, b.x, b.y);
      applyStroke(ctx, layer.stroke);
      ctx.stroke();
      clearShadow(ctx);
      const tangentAngle = Math.atan2(b.y - cp.y, b.x - cp.x);
      drawArrowHead(ctx, b, tangentAngle, layer.stroke, layer.arrowHead ?? 'triangle');
      break;
    }
    case 'rect': {
      traceRoundedRect(ctx, 0, 0, width, height, layer.borderRadius ?? 6);
      if (layer.fill) {
        ctx.fillStyle = layer.fill;
        ctx.fill();
        clearShadow(ctx);
      }
      if (layer.stroke.width > 0) {
        applyStroke(ctx, layer.stroke);
        ctx.stroke();
      }
      break;
    }
    case 'ellipse': {
      ctx.beginPath();
      ctx.ellipse(
        width / 2,
        height / 2,
        Math.max(0, width / 2),
        Math.max(0, height / 2),
        0,
        0,
        Math.PI * 2,
      );
      if (layer.fill) {
        ctx.fillStyle = layer.fill;
        ctx.fill();
        clearShadow(ctx);
      }
      if (layer.stroke.width > 0) {
        applyStroke(ctx, layer.stroke);
        ctx.stroke();
      }
      break;
    }
    case 'highlight': {
      ctx.save();
      traceRoundedRect(ctx, 0, 0, width, height, layer.borderRadius ?? 4);
      ctx.fillStyle = layer.fill ?? '#FBBF24';
      ctx.fill();
      ctx.restore();
      break;
    }
    case 'step': {
      const label = String(layer.stepNumber ?? 1);
      const r = Math.min(width, height) / 2;
      const isPill = width > height * 1.35;
      if (isPill) {
        traceRoundedRect(ctx, 0, 0, width, height, r);
      } else {
        ctx.beginPath();
        ctx.arc(width / 2, height / 2, Math.max(8, r), 0, Math.PI * 2);
      }
      ctx.fillStyle = layer.fill ?? '#B9A6FF';
      ctx.fill();
      clearShadow(ctx);
      if (layer.stroke.width > 0) {
        applyStroke(ctx, layer.stroke);
        ctx.stroke();
      }
      ctx.fillStyle = layer.textColor ?? '#050507';
      ctx.font = `700 ${layer.fontSize ?? Math.max(12, Math.round(r * 1.05))}px ${fontFamily}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, width / 2, height / 2 + 0.5);
      break;
    }
    case 'label': {
      const text = layer.text ?? '';
      const r = layer.borderRadius ?? 8;
      traceRoundedRect(ctx, 0, 0, width, height, r);
      ctx.fillStyle = layer.fill ?? '#13131b';
      ctx.fill();
      clearShadow(ctx);
      if (layer.stroke.width > 0) {
        applyStroke(ctx, layer.stroke);
        ctx.stroke();
      }
      if (text) {
        ctx.fillStyle = layer.textColor ?? '#F4F4F8';
        ctx.font = `600 ${fontSize}px ${fontFamily}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, width / 2, height / 2 + 0.5);
      }
      break;
    }
    case 'callout': {
      const r = Math.min(layer.borderRadius ?? 12, width / 4, height / 4);
      const tailH = Math.min(18, height * 0.24);
      const bodyH = Math.max(20, height - tailH);
      const tailX = Math.max(r + 12, Math.min(width - r - 12, width * 0.28));

      ctx.beginPath();
      ctx.moveTo(r, 0);
      ctx.lineTo(width - r, 0);
      ctx.quadraticCurveTo(width, 0, width, r);
      ctx.lineTo(width, bodyH - r);
      ctx.quadraticCurveTo(width, bodyH, width - r, bodyH);
      ctx.lineTo(tailX + 12, bodyH);
      ctx.lineTo(tailX - 4, height);
      ctx.lineTo(tailX - 8, bodyH);
      ctx.lineTo(r, bodyH);
      ctx.quadraticCurveTo(0, bodyH, 0, bodyH - r);
      ctx.lineTo(0, r);
      ctx.quadraticCurveTo(0, 0, r, 0);
      ctx.closePath();

      ctx.fillStyle = layer.fill ?? '#13131b';
      ctx.fill();
      clearShadow(ctx);
      if (layer.stroke.width > 0) {
        applyStroke(ctx, layer.stroke);
        ctx.stroke();
      }
      if (layer.text) {
        ctx.fillStyle = layer.textColor ?? '#F4F4F8';
        ctx.font = `500 ${fontSize}px ${fontFamily}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(layer.text, width / 2, bodyH / 2 + 0.5, Math.max(10, width - 20));
      }
      break;
    }
    case 'magnifier': {
      clearShadow(ctx);
      renderMagnifier(ctx, layer, renderCtx);
      break;
    }
    case 'measurement': {
      clearShadow(ctx);
      renderMeasurement(ctx, layer);
      break;
    }
  }

  ctx.restore();
}

export function hitTestAnnotationLayer(point: Point2D, layer: AnnotationLayer): boolean {
  if (!layer.visible) return false;
  const local = worldToLocal(point, layer.transform);
  const { width, height } = layer.transform;
  const tol = Math.max(8, layer.stroke.width + 4);

  switch (layer.kind) {
    case 'line':
    case 'arrow':
    case 'measurement': {
      const a = layer.points?.[0] ?? { x: 0, y: height / 2 };
      const b = layer.points?.[1] ?? { x: width, y: height / 2 };
      return pointToSegmentDistance(local, a, b) <= tol;
    }
    case 'freehand': {
      const pts = layer.points ?? [];
      for (let i = 0; i < pts.length - 1; i++) {
        if (pointToSegmentDistance(local, pts[i]!, pts[i + 1]!) <= tol) return true;
      }
      return pts.length === 1 && Math.hypot(local.x - pts[0]!.x, local.y - pts[0]!.y) <= tol;
    }
    case 'ellipse':
    case 'magnifier':
    case 'step': {
      const rx = width / 2;
      const ry = height / 2;
      if (rx <= 0 || ry <= 0) return false;
      const dx = (local.x - rx) / (rx + 4);
      const dy = (local.y - ry) / (ry + 4);
      return dx * dx + dy * dy <= 1;
    }
    default:
      return pointInRect(local, { x: 0, y: 0, width, height }, 4);
  }
}
