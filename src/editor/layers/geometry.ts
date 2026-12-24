/** Minimal 2D geometry types shared across layer renderers and hit-testing. */
export interface Point2D {
  x: number;
  y: number;
}

export interface Rect2D {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LayerTransform2D {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  scaleX: number;
  scaleY: number;
}

export type CanvasContext2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export type ResizeHandleId = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

export interface HandlePosition {
  id: ResizeHandleId | 'rotate';
  x: number;
  y: number;
}

export const RESIZE_HANDLE_IDS: readonly ResizeHandleId[] = [
  'nw',
  'n',
  'ne',
  'e',
  'se',
  's',
  'sw',
  'w',
];

export const ROTATION_HANDLE_OFFSET = 28;

export function degreesToRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function getTransformCenter(t: LayerTransform2D): Point2D {
  return {
    x: t.x + (t.width * t.scaleX) / 2,
    y: t.y + (t.height * t.scaleY) / 2,
  };
}

/** Transforms a world-space point into the layer's unscaled local space (origin at top-left). */
export function worldToLocal(point: Point2D, t: LayerTransform2D): Point2D {
  const sx = t.scaleX === 0 ? 1e-6 : t.scaleX;
  const sy = t.scaleY === 0 ? 1e-6 : t.scaleY;
  const cx = t.x + (t.width * t.scaleX) / 2;
  const cy = t.y + (t.height * t.scaleY) / 2;
  const dx = point.x - cx;
  const dy = point.y - cy;
  const rad = -degreesToRadians(t.rotation);
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const rx = dx * cos - dy * sin;
  const ry = dx * sin + dy * cos;
  return {
    x: rx / sx + t.width / 2,
    y: ry / sy + t.height / 2,
  };
}

/** Transforms a layer-local point (origin at top-left) into world space. */
export function localToWorld(local: Point2D, t: LayerTransform2D): Point2D {
  const cx = t.x + (t.width * t.scaleX) / 2;
  const cy = t.y + (t.height * t.scaleY) / 2;
  const lx = (local.x - t.width / 2) * t.scaleX;
  const ly = (local.y - t.height / 2) * t.scaleY;
  const rad = degreesToRadians(t.rotation);
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return {
    x: cx + lx * cos - ly * sin,
    y: cy + lx * sin + ly * cos,
  };
}

export function getRotatedCorners(t: LayerTransform2D): [Point2D, Point2D, Point2D, Point2D] {
  return [
    localToWorld({ x: 0, y: 0 }, t),
    localToWorld({ x: t.width, y: 0 }, t),
    localToWorld({ x: t.width, y: t.height }, t),
    localToWorld({ x: 0, y: t.height }, t),
  ];
}

export function getAxisAlignedBounds(t: LayerTransform2D): Rect2D {
  const corners = getRotatedCorners(t);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const c of corners) {
    if (c.x < minX) minX = c.x;
    if (c.y < minY) minY = c.y;
    if (c.x > maxX) maxX = c.x;
    if (c.y > maxY) maxY = c.y;
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

export function unionRects(rects: readonly Rect2D[]): Rect2D | null {
  if (rects.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const r of rects) {
    if (r.x < minX) minX = r.x;
    if (r.y < minY) minY = r.y;
    if (r.x + r.width > maxX) maxX = r.x + r.width;
    if (r.y + r.height > maxY) maxY = r.y + r.height;
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

export function rectsIntersect(a: Rect2D, b: Rect2D): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

export function pointInRect(p: Point2D, r: Rect2D, padding = 0): boolean {
  return (
    p.x >= r.x - padding &&
    p.x <= r.x + r.width + padding &&
    p.y >= r.y - padding &&
    p.y <= r.y + r.height + padding
  );
}

/** Distance from point p to line segment a-b. */
export function pointToSegmentDistance(p: Point2D, a: Point2D, b: Point2D): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

export function getHandlePositions(t: LayerTransform2D, zoom = 1): HandlePosition[] {
  const w = t.width;
  const h = t.height;
  const rotDist = ROTATION_HANDLE_OFFSET / Math.max(zoom, 0.05);
  const sy = Math.abs(t.scaleY) || 1;
  const localHandles: Array<{ id: ResizeHandleId | 'rotate'; p: Point2D }> = [
    { id: 'nw', p: { x: 0, y: 0 } },
    { id: 'n', p: { x: w / 2, y: 0 } },
    { id: 'ne', p: { x: w, y: 0 } },
    { id: 'e', p: { x: w, y: h / 2 } },
    { id: 'se', p: { x: w, y: h } },
    { id: 's', p: { x: w / 2, y: h } },
    { id: 'sw', p: { x: 0, y: h } },
    { id: 'w', p: { x: 0, y: h / 2 } },
    { id: 'rotate', p: { x: w / 2, y: -rotDist / sy } },
  ];
  return localHandles.map(({ id, p }) => {
    const wp = localToWorld(p, t);
    return { id, x: wp.x, y: wp.y };
  });
}

/** Draws a rounded rectangle path with clamped per-corner radius. */
export function traceRoundedRect(
  ctx: CanvasContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  ctx.beginPath();
  if (r <= 0.001) {
    ctx.rect(x, y, width, height);
    return;
  }
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/** Draws a smooth continuous squircle (superellipse approximation) clip path. */
export function traceSquircleRect(
  ctx: CanvasContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  if (r <= 0.001) {
    ctx.beginPath();
    ctx.rect(x, y, width, height);
    return;
  }
  // Smooth bezier approximation with extended shoulder control points
  const s = Math.min(r * 1.28, width / 2, height / 2);
  const c = r * 0.44;
  ctx.beginPath();
  ctx.moveTo(x + s, y);
  ctx.lineTo(x + width - s, y);
  ctx.bezierCurveTo(x + width - c, y, x + width, y + c, x + width, y + s);
  ctx.lineTo(x + width, y + height - s);
  ctx.bezierCurveTo(
    x + width,
    y + height - c,
    x + width - c,
    y + height,
    x + width - s,
    y + height,
  );
  ctx.lineTo(x + s, y + height);
  ctx.bezierCurveTo(x + c, y + height, x, y + height - c, x, y + height - s);
  ctx.lineTo(x, y + s);
  ctx.bezierCurveTo(x, y + c, x + c, y, x + s, y);
  ctx.closePath();
}

/** Applies a layer's transform (translate to center, rotate, scale, translate back to top-left). */
export function applyLayerTransform(ctx: CanvasContext2D, t: LayerTransform2D): void {
  const cx = t.x + (t.width * t.scaleX) / 2;
  const cy = t.y + (t.height * t.scaleY) / 2;
  ctx.translate(cx, cy);
  if (t.rotation !== 0) {
    ctx.rotate(degreesToRadians(t.rotation));
  }
  if (t.scaleX !== 1 || t.scaleY !== 1) {
    ctx.scale(t.scaleX, t.scaleY);
  }
  ctx.translate(-t.width / 2, -t.height / 2);
}

/** Multiplies opacity onto ctx.globalAlpha safely clamped to [0, 1]. */
export function clampOpacity(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.max(0, Math.min(1, value));
}
