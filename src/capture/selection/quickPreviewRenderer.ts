import type { QuickPreviewAnnotation } from '@/domain/documents';

export type { QuickPreviewAnnotation };
export type QuickPreviewTool = QuickPreviewAnnotation['tool'];

export interface QuickPoint {
  readonly x: number;
  readonly y: number;
}

export function mapClientToImageCoords(
  clientX: number,
  clientY: number,
  displayRect: { left: number; top: number; width: number; height: number },
  imageWidth: number,
  imageHeight: number,
): QuickPoint {
  const safeW = Math.max(1, displayRect.width);
  const safeH = Math.max(1, displayRect.height);
  const relX = Math.min(1, Math.max(0, (clientX - displayRect.left) / safeW));
  const relY = Math.min(1, Math.max(0, (clientY - displayRect.top) / safeH));
  return {
    x: Math.round(relX * imageWidth * 10) / 10,
    y: Math.round(relY * imageHeight * 10) / 10,
  };
}

function drawSmoothPolyline(ctx: CanvasRenderingContext2D, points: readonly QuickPoint[]): void {
  const first = points[0];
  if (!first) return;
  ctx.beginPath();
  ctx.moveTo(first.x, first.y);
  if (points.length === 1) {
    ctx.lineTo(first.x + 0.1, first.y + 0.1);
    ctx.stroke();
    return;
  }
  for (let i = 1; i < points.length - 1; i += 1) {
    const curr = points[i];
    const next = points[i + 1];
    if (!curr || !next) continue;
    const midX = (curr.x + next.x) / 2;
    const midY = (curr.y + next.y) / 2;
    ctx.quadraticCurveTo(curr.x, curr.y, midX, midY);
  }
  const last = points[points.length - 1];
  if (last) ctx.lineTo(last.x, last.y);
  ctx.stroke();
}

function drawArrow(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  strokeWidth: number,
  color: string,
): void {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len < 1) return;

  const angle = Math.atan2(dy, dx);
  const headLen = Math.max(12, strokeWidth * 3.4);
  const headWidth = headLen * 0.62;
  const shaftEndX = x2 - Math.cos(angle) * headLen * 0.65;
  const shaftEndY = y2 - Math.sin(angle) * headLen * 0.65;

  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = strokeWidth;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(shaftEndX, shaftEndY);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(
    x2 - headLen * Math.cos(angle) + headWidth * Math.sin(angle),
    y2 - headLen * Math.sin(angle) - headWidth * Math.cos(angle),
  );
  ctx.lineTo(
    x2 - headLen * Math.cos(angle) - headWidth * Math.sin(angle),
    y2 - headLen * Math.sin(angle) + headWidth * Math.cos(angle),
  );
  ctx.closePath();
  ctx.fill();
}

function drawFrostedBlur(
  ctx: CanvasRenderingContext2D,
  baseCanvas: HTMLCanvasElement,
  x: number,
  y: number,
  width: number,
  height: number,
  intensity: number,
): void {
  const bx = Math.max(0, Math.round(x));
  const by = Math.max(0, Math.round(y));
  const bw = Math.min(baseCanvas.width - bx, Math.round(width));
  const bh = Math.min(baseCanvas.height - by, Math.round(height));
  if (bw < 2 || bh < 2) return;

  // Real frosted mosaic sampled directly from the base screenshot canvas.
  const block = Math.max(6, Math.round(intensity));
  const sampleW = Math.max(1, Math.round(bw / block));
  const sampleH = Math.max(1, Math.round(bh / block));
  const scratch = document.createElement('canvas');
  scratch.width = sampleW;
  scratch.height = sampleH;
  try {
    const sctx = scratch.getContext('2d');
    if (!sctx) return;
    sctx.imageSmoothingEnabled = true;
    sctx.drawImage(baseCanvas, bx, by, bw, bh, 0, 0, sampleW, sampleH);

    ctx.save();
    ctx.beginPath();
    ctx.rect(bx, by, bw, bh);
    ctx.clip();
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(scratch, 0, 0, sampleW, sampleH, bx, by, bw, bh);
    ctx.imageSmoothingEnabled = true;
    ctx.fillStyle = 'rgba(12, 12, 17, 0.12)';
    ctx.fillRect(bx, by, bw, bh);
    ctx.restore();
  } finally {
    scratch.width = 0;
    scratch.height = 0;
  }
}

export function renderQuickPreviewAnnotation(
  ctx: CanvasRenderingContext2D,
  baseCanvas: HTMLCanvasElement,
  annotation: QuickPreviewAnnotation,
): void {
  ctx.save();
  switch (annotation.tool) {
    case 'draw':
      ctx.strokeStyle = annotation.color;
      ctx.lineWidth = annotation.strokeWidth;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      drawSmoothPolyline(ctx, annotation.points);
      break;
    case 'highlight':
      ctx.globalAlpha = 0.38;
      ctx.strokeStyle = annotation.color;
      ctx.lineWidth = annotation.strokeWidth;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      drawSmoothPolyline(ctx, annotation.points);
      break;
    case 'rect':
      ctx.strokeStyle = annotation.color;
      ctx.lineWidth = annotation.strokeWidth;
      ctx.lineJoin = 'round';
      ctx.strokeRect(annotation.x, annotation.y, annotation.width, annotation.height);
      break;
    case 'arrow':
      drawArrow(
        ctx,
        annotation.x1,
        annotation.y1,
        annotation.x2,
        annotation.y2,
        annotation.strokeWidth,
        annotation.color,
      );
      break;
    case 'blur':
      drawFrostedBlur(
        ctx,
        baseCanvas,
        annotation.x,
        annotation.y,
        annotation.width,
        annotation.height,
        annotation.intensity,
      );
      break;
  }
  ctx.restore();
}

export function renderQuickPreviewFrame(
  targetCanvas: HTMLCanvasElement,
  baseCanvas: HTMLCanvasElement,
  annotations: readonly QuickPreviewAnnotation[],
  draft?: QuickPreviewAnnotation | null,
): void {
  if (targetCanvas.width !== baseCanvas.width) targetCanvas.width = baseCanvas.width;
  if (targetCanvas.height !== baseCanvas.height) targetCanvas.height = baseCanvas.height;
  const ctx = targetCanvas.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, targetCanvas.width, targetCanvas.height);
  ctx.drawImage(baseCanvas, 0, 0);
  for (const ann of annotations) {
    renderQuickPreviewAnnotation(ctx, baseCanvas, ann);
  }
  if (draft) {
    renderQuickPreviewAnnotation(ctx, baseCanvas, draft);
    if (draft.tool === 'blur') {
      ctx.save();
      ctx.strokeStyle = '#B9A6FF';
      ctx.lineWidth = Math.max(1.5, baseCanvas.width / 640);
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(draft.x, draft.y, draft.width, draft.height);
      ctx.restore();
    }
  }
}

export async function exportAnnotatedPng(
  baseCanvas: HTMLCanvasElement,
  annotations: readonly QuickPreviewAnnotation[],
): Promise<{ blob: Blob; dataUrl: string }> {
  const flat = document.createElement('canvas');
  flat.width = baseCanvas.width;
  flat.height = baseCanvas.height;
  try {
    renderQuickPreviewFrame(flat, baseCanvas, annotations);
    const dataUrl = flat.toDataURL('image/png');
    const blob = await new Promise<Blob>((resolve, reject) => {
      flat.toBlob((out) => {
        if (out) resolve(out);
        else reject(new Error('Failed to encode annotated PNG.'));
      }, 'image/png');
    });
    return { blob, dataUrl };
  } finally {
    flat.width = 0;
    flat.height = 0;
  }
}
