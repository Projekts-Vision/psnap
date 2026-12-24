import {
  type CanvasContext2D,
  type LayerTransform2D,
  type Rect2D,
  getHandlePositions,
  getRotatedCorners,
} from '@/editor/layers/geometry';
import type { SnapGuideLine } from './SnapEngine';

export interface OverlayChromeState {
  viewport: { panX: number; panY: number; zoom: number };
  canvasWidth: number;
  canvasHeight: number;
  selectedTransforms: readonly LayerTransform2D[];
  hoveredTransform?: LayerTransform2D | null;
  snapGuides?: readonly SnapGuideLine[];
  marqueeRect?: Rect2D | null;
  showRulers?: boolean;
  accentColor?: string;
  rulerBgColor?: string;
  rulerTextColor?: string;
  surfaceWidth: number;
  surfaceHeight: number;
}

const DEFAULT_ACCENT = '#B9A6FF';
const RULER_SIZE = 22;

function toScreen(
  wx: number,
  wy: number,
  vp: OverlayChromeState['viewport'],
): { x: number; y: number } {
  return {
    x: wx * vp.zoom + vp.panX,
    y: wy * vp.zoom + vp.panY,
  };
}

/** Interactive-only canvas chrome (selection boxes, handles, rulers, snap guides, marquee). Never drawn in export. */
export function renderOverlayChrome(ctx: CanvasContext2D, state: OverlayChromeState): void {
  const accent = state.accentColor ?? DEFAULT_ACCENT;
  const vp = state.viewport;

  ctx.save();

  // Hover outline
  if (state.hoveredTransform) {
    drawTransformOutline(ctx, state.hoveredTransform, vp, accent, 1, 0.55);
  }

  // Snap guides
  if (state.snapGuides && state.snapGuides.length > 0) {
    ctx.save();
    ctx.strokeStyle = '#F472B6';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    for (const guide of state.snapGuides) {
      ctx.beginPath();
      if (guide.axis === 'x') {
        const p1 = toScreen(guide.position, guide.start, vp);
        const p2 = toScreen(guide.position, guide.end, vp);
        ctx.moveTo(Math.round(p1.x) + 0.5, p1.y);
        ctx.lineTo(Math.round(p2.x) + 0.5, p2.y);
      } else {
        const p1 = toScreen(guide.start, guide.position, vp);
        const p2 = toScreen(guide.end, guide.position, vp);
        ctx.moveTo(p1.x, Math.round(p1.y) + 0.5);
        ctx.lineTo(p2.x, Math.round(p2.y) + 0.5);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  // Selection outlines & handles
  for (const t of state.selectedTransforms) {
    drawTransformOutline(ctx, t, vp, accent, 1.5, 1);
  }
  if (state.selectedTransforms.length === 1) {
    drawHandles(ctx, state.selectedTransforms[0]!, vp, accent);
  } else if (state.selectedTransforms.length > 1) {
    drawMultiSelectBox(ctx, state.selectedTransforms, vp, accent);
  }

  // Marquee drag box
  if (state.marqueeRect) {
    const p1 = toScreen(state.marqueeRect.x, state.marqueeRect.y, vp);
    const w = state.marqueeRect.width * vp.zoom;
    const h = state.marqueeRect.height * vp.zoom;
    ctx.save();
    ctx.fillStyle = 'rgba(185, 166, 255, 0.12)';
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1;
    ctx.fillRect(p1.x, p1.y, w, h);
    ctx.strokeRect(Math.round(p1.x) + 0.5, Math.round(p1.y) + 0.5, Math.round(w), Math.round(h));
    ctx.restore();
  }

  // Optional screen-space rulers
  if (state.showRulers) {
    drawRulers(ctx, state);
  }

  ctx.restore();
}

function drawTransformOutline(
  ctx: CanvasContext2D,
  t: LayerTransform2D,
  vp: OverlayChromeState['viewport'],
  color: string,
  lineWidth: number,
  alpha: number,
): void {
  const corners = getRotatedCorners(t).map((c) => toScreen(c.x, c.y, vp));
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.beginPath();
  ctx.moveTo(corners[0]!.x, corners[0]!.y);
  ctx.lineTo(corners[1]!.x, corners[1]!.y);
  ctx.lineTo(corners[2]!.x, corners[2]!.y);
  ctx.lineTo(corners[3]!.x, corners[3]!.y);
  ctx.closePath();
  ctx.stroke();
  ctx.restore();
}

function drawHandles(
  ctx: CanvasContext2D,
  t: LayerTransform2D,
  vp: OverlayChromeState['viewport'],
  accent: string,
): void {
  const handles = getHandlePositions(t, vp.zoom);
  const rotHandle = handles.find((h) => h.id === 'rotate');
  const northHandle = handles.find((h) => h.id === 'n');

  ctx.save();
  if (rotHandle && northHandle) {
    const p1 = toScreen(northHandle.x, northHandle.y, vp);
    const p2 = toScreen(rotHandle.x, rotHandle.y, vp);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);
    ctx.stroke();
  }

  for (const h of handles) {
    const sp = toScreen(h.x, h.y, vp);
    ctx.fillStyle = '#0c0c11';
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.75;
    if (h.id === 'rotate') {
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else {
      const size = 8;
      ctx.beginPath();
      ctx.rect(sp.x - size / 2, sp.y - size / 2, size, size);
      ctx.fill();
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawMultiSelectBox(
  ctx: CanvasContext2D,
  transforms: readonly LayerTransform2D[],
  vp: OverlayChromeState['viewport'],
  accent: string,
): void {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const t of transforms) {
    for (const c of getRotatedCorners(t)) {
      if (c.x < minX) minX = c.x;
      if (c.y < minY) minY = c.y;
      if (c.x > maxX) maxX = c.x;
      if (c.y > maxY) maxY = c.y;
    }
  }
  const p1 = toScreen(minX, minY, vp);
  const p2 = toScreen(maxX, maxY, vp);
  ctx.save();
  ctx.strokeStyle = accent;
  ctx.lineWidth = 1.25;
  ctx.setLineDash([5, 4]);
  ctx.strokeRect(p1.x, p1.y, p2.x - p1.x, p2.y - p1.y);
  ctx.restore();
}

function chooseRulerStep(zoom: number): number {
  const targetPx = 80;
  const raw = targetPx / Math.max(zoom, 0.05);
  const candidates = [5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000];
  for (const c of candidates) {
    if (c >= raw) return c;
  }
  return 5000;
}

function drawRulers(ctx: CanvasContext2D, state: OverlayChromeState): void {
  const bg = state.rulerBgColor ?? '#0c0c11';
  const fg = state.rulerTextColor ?? '#9A9AAE';
  const { zoom, panX, panY } = state.viewport;
  const step = chooseRulerStep(zoom);

  ctx.save();
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, state.surfaceWidth, RULER_SIZE);
  ctx.fillRect(0, 0, RULER_SIZE, state.surfaceHeight);

  ctx.strokeStyle = 'rgba(255,255,255,0.1)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, RULER_SIZE - 0.5);
  ctx.lineTo(state.surfaceWidth, RULER_SIZE - 0.5);
  ctx.moveTo(RULER_SIZE - 0.5, 0);
  ctx.lineTo(RULER_SIZE - 0.5, state.surfaceHeight);
  ctx.stroke();

  ctx.fillStyle = fg;
  ctx.strokeStyle = fg;
  ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.textBaseline = 'top';

  const startX = Math.floor(-panX / zoom / step) * step;
  const endX = Math.ceil((state.surfaceWidth - panX) / zoom / step) * step;
  for (let wx = startX; wx <= endX; wx += step) {
    const sx = wx * zoom + panX;
    if (sx < RULER_SIZE) continue;
    ctx.beginPath();
    ctx.moveTo(Math.round(sx) + 0.5, RULER_SIZE - 6);
    ctx.lineTo(Math.round(sx) + 0.5, RULER_SIZE);
    ctx.stroke();
    ctx.fillText(String(wx), sx + 3, 4);
  }

  const startY = Math.floor(-panY / zoom / step) * step;
  const endY = Math.ceil((state.surfaceHeight - panY) / zoom / step) * step;
  for (let wy = startY; wy <= endY; wy += step) {
    const sy = wy * zoom + panY;
    if (sy < RULER_SIZE) continue;
    ctx.beginPath();
    ctx.moveTo(RULER_SIZE - 6, Math.round(sy) + 0.5);
    ctx.lineTo(RULER_SIZE, Math.round(sy) + 0.5);
    ctx.stroke();
    ctx.save();
    ctx.translate(4, sy + 3);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = 'right';
    ctx.fillText(String(wy), 0, 0);
    ctx.restore();
  }

  // Corner cap
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, RULER_SIZE - 1, RULER_SIZE - 1);
  ctx.restore();
}
