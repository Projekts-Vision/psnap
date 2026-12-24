import type { ShapeLayer, StrokeStyle } from '@/domain/documents';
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
import { applyShadowStyle, clearShadow } from './types';

function applyStroke(ctx: CanvasContext2D, stroke: StrokeStyle): void {
  ctx.strokeStyle = stroke.color;
  ctx.lineWidth = stroke.width;
  ctx.lineCap = stroke.lineCap ?? 'round';
  ctx.lineJoin = stroke.lineJoin ?? 'round';
  ctx.setLineDash(stroke.dash ?? []);
}

function traceStarPath(ctx: CanvasContext2D, width: number, height: number, spikes = 5): void {
  const cx = width / 2;
  const cy = height / 2;
  const outerX = width / 2;
  const outerY = height / 2;
  const innerX = outerX * 0.44;
  const innerY = outerY * 0.44;
  const step = Math.PI / spikes;

  ctx.beginPath();
  for (let i = 0; i < spikes * 2; i++) {
    const angle = -Math.PI / 2 + i * step;
    const rx = i % 2 === 0 ? outerX : innerX;
    const ry = i % 2 === 0 ? outerY : innerY;
    const x = cx + Math.cos(angle) * rx;
    const y = cy + Math.sin(angle) * ry;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function traceShapePath(ctx: CanvasContext2D, layer: ShapeLayer): void {
  const { width, height } = layer.transform;
  switch (layer.shape) {
    case 'rect': {
      traceRoundedRect(ctx, 0, 0, width, height, layer.borderRadius ?? 0);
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
      ctx.closePath();
      break;
    }
    case 'line': {
      ctx.beginPath();
      if (layer.points && layer.points.length >= 2) {
        ctx.moveTo(layer.points[0]!.x, layer.points[0]!.y);
        for (let i = 1; i < layer.points.length; i++) {
          ctx.lineTo(layer.points[i]!.x, layer.points[i]!.y);
        }
      } else {
        ctx.moveTo(0, height / 2);
        ctx.lineTo(width, height / 2);
      }
      break;
    }
    case 'polygon': {
      ctx.beginPath();
      if (layer.points && layer.points.length >= 3) {
        ctx.moveTo(layer.points[0]!.x, layer.points[0]!.y);
        for (let i = 1; i < layer.points.length; i++) {
          ctx.lineTo(layer.points[i]!.x, layer.points[i]!.y);
        }
      } else {
        // Default regular hexagon
        const sides = 6;
        const cx = width / 2;
        const cy = height / 2;
        for (let i = 0; i < sides; i++) {
          const angle = -Math.PI / 2 + (i * Math.PI * 2) / sides;
          const x = cx + Math.cos(angle) * (width / 2);
          const y = cy + Math.sin(angle) * (height / 2);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
      }
      ctx.closePath();
      break;
    }
    case 'star': {
      traceStarPath(ctx, width, height, 5);
      break;
    }
  }
}

/** Renders a vector shape layer (rect, ellipse, line, polygon, star). */
export function renderShapeLayer(ctx: CanvasContext2D, layer: ShapeLayer): void {
  if (!layer.visible) return;
  ctx.save();
  applyLayerTransform(ctx, layer.transform);
  ctx.globalAlpha *= clampOpacity(layer.opacity);

  if (layer.shadow) {
    applyShadowStyle(ctx, layer.shadow);
  }

  traceShapePath(ctx, layer);
  if (layer.fill && layer.fill !== 'transparent' && layer.shape !== 'line') {
    ctx.fillStyle = layer.fill;
    ctx.fill();
    clearShadow(ctx);
  }
  if (layer.stroke && layer.stroke.width > 0) {
    applyStroke(ctx, layer.stroke);
    ctx.stroke();
  }

  ctx.restore();
}

export function hitTestShapeLayer(point: Point2D, layer: ShapeLayer): boolean {
  if (!layer.visible) return false;
  const local = worldToLocal(point, layer.transform);
  const { width, height } = layer.transform;
  const tol = Math.max(6, (layer.stroke?.width ?? 0) / 2 + 4);

  if (layer.shape === 'line') {
    const a = layer.points?.[0] ?? { x: 0, y: height / 2 };
    const b = layer.points?.[1] ?? { x: width, y: height / 2 };
    return pointToSegmentDistance(local, a, b) <= tol;
  }
  if (layer.shape === 'ellipse') {
    const rx = width / 2;
    const ry = height / 2;
    if (rx <= 0 || ry <= 0) return false;
    const dx = (local.x - rx) / (rx + tol * 0.5);
    const dy = (local.y - ry) / (ry + tol * 0.5);
    return dx * dx + dy * dy <= 1;
  }
  return pointInRect(local, { x: 0, y: 0, width, height }, 2);
}
