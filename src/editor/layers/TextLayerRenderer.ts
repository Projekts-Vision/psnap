import type { TextLayer } from '@/domain/documents';
import {
  type CanvasContext2D,
  type Point2D,
  applyLayerTransform,
  clampOpacity,
  pointInRect,
  traceRoundedRect,
  worldToLocal,
} from './geometry';
import { applyShadowStyle, clearShadow } from './types';

function measureLineWithSpacing(ctx: CanvasContext2D, text: string, letterSpacing: number): number {
  if (letterSpacing === 0 || text.length <= 1) {
    return ctx.measureText(text).width;
  }
  let width = 0;
  for (let i = 0; i < text.length; i++) {
    width += ctx.measureText(text[i]!).width;
    if (i < text.length - 1) width += letterSpacing;
  }
  return width;
}

function drawTextWithSpacing(
  ctx: CanvasContext2D,
  text: string,
  x: number,
  y: number,
  letterSpacing: number,
): void {
  if (letterSpacing === 0 || text.length <= 1) {
    ctx.fillText(text, x, y);
    return;
  }
  let cursor = x;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    ctx.fillText(ch, cursor, y);
    cursor += ctx.measureText(ch).width + letterSpacing;
  }
}

/** Word-wraps multiline text into display lines fitting within maxWidth. */
export function wrapTextLines(
  ctx: CanvasContext2D,
  text: string,
  maxWidth: number,
  letterSpacing = 0,
): string[] {
  const paragraphs = text.split('\n');
  if (maxWidth <= 0) return paragraphs;
  const lines: string[] = [];

  for (const para of paragraphs) {
    if (para.length === 0) {
      lines.push('');
      continue;
    }
    const words = para.split(/(\s+)/);
    let current = '';
    for (const token of words) {
      const candidate = current + token;
      if (current === '' || measureLineWithSpacing(ctx, candidate, letterSpacing) <= maxWidth) {
        current = candidate;
      } else {
        if (current.trimEnd().length > 0) {
          lines.push(current.trimEnd());
        }
        const trimmed = token.trimStart();
        if (measureLineWithSpacing(ctx, trimmed, letterSpacing) > maxWidth) {
          // Break oversized single word by character
          let chunk = '';
          for (const ch of trimmed) {
            if (chunk !== '' && measureLineWithSpacing(ctx, chunk + ch, letterSpacing) > maxWidth) {
              lines.push(chunk);
              chunk = ch;
            } else {
              chunk += ch;
            }
          }
          current = chunk;
        } else {
          current = trimmed;
        }
      }
    }
    lines.push(current.trimEnd());
  }

  return lines;
}

/** Renders a multiline text layer with background pill, padding, alignment, underline, and shadow. */
export function renderTextLayer(ctx: CanvasContext2D, layer: TextLayer): void {
  if (!layer.visible) return;
  const { width, height } = layer.transform;
  const { style } = layer;
  const padTop = layer.padding?.top ?? 0;
  const padRight = layer.padding?.right ?? 0;
  const padBottom = layer.padding?.bottom ?? 0;
  const padLeft = layer.padding?.left ?? 0;
  const innerW = Math.max(0, width - padLeft - padRight);
  const innerH = Math.max(0, height - padTop - padBottom);
  const letterSpacing = style.letterSpacing ?? 0;

  ctx.save();
  applyLayerTransform(ctx, layer.transform);
  ctx.globalAlpha *= clampOpacity(layer.opacity);

  if (layer.backgroundColor) {
    if (layer.shadow) {
      applyShadowStyle(ctx, layer.shadow);
    }
    traceRoundedRect(ctx, 0, 0, width, height, layer.borderRadius ?? 0);
    ctx.fillStyle = layer.backgroundColor;
    ctx.fill();
    clearShadow(ctx);
  } else if (layer.shadow) {
    applyShadowStyle(ctx, layer.shadow);
  }

  const italic = style.italic ? 'italic ' : '';
  ctx.font = `${italic}${style.fontWeight} ${style.fontSize}px ${style.fontFamily}`;
  ctx.fillStyle = style.color;
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';

  const lines = wrapTextLines(ctx, layer.text, innerW, letterSpacing);
  const linePx = style.fontSize * style.lineHeight;
  const blockH = lines.length * linePx;

  let startY = padTop;
  if (style.verticalAlign === 'middle') {
    startY = padTop + (innerH - blockH) / 2;
  } else if (style.verticalAlign === 'bottom') {
    startY = padTop + innerH - blockH;
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const lineW = measureLineWithSpacing(ctx, line, letterSpacing);
    let drawX = padLeft;
    if (style.align === 'center') {
      drawX = padLeft + (innerW - lineW) / 2;
    } else if (style.align === 'right') {
      drawX = padLeft + innerW - lineW;
    }
    const drawY = startY + i * linePx + (linePx - style.fontSize) * 0.18;
    drawTextWithSpacing(ctx, line, drawX, drawY, letterSpacing);

    if (style.underline && lineW > 0) {
      clearShadow(ctx);
      ctx.fillRect(drawX, drawY + style.fontSize * 1.04, lineW, Math.max(1, style.fontSize * 0.06));
      if (!layer.backgroundColor && layer.shadow) {
        applyShadowStyle(ctx, layer.shadow);
      }
    }
  }

  ctx.restore();
}

export function hitTestTextLayer(point: Point2D, layer: TextLayer): boolean {
  if (!layer.visible) return false;
  const local = worldToLocal(point, layer.transform);
  return pointInRect(local, {
    x: 0,
    y: 0,
    width: layer.transform.width,
    height: layer.transform.height,
  });
}
