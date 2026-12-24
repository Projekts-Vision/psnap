import type { BackgroundDefinition, CanvasPadding } from '@/domain/documents';
import { type CanvasContext2D, type Rect2D, clampOpacity, degreesToRadians } from './geometry';
import { type AssetRegistry, getSourceSize, lookupAsset, setCanvasFilter } from './types';

export interface BackgroundRenderOptions {
  includeCheckerboard?: boolean;
  checkerSize?: number;
  checkerColorA?: string;
  checkerColorB?: string;
  assets?: AssetRegistry;
  textures?: AssetRegistry;
}

/** Computes the inner content rectangle after applying canvas padding/inset. */
export function getInsetRect(width: number, height: number, padding?: CanvasPadding): Rect2D {
  if (!padding) {
    return { x: 0, y: 0, width, height };
  }
  const x = Math.max(0, padding.left);
  const y = Math.max(0, padding.top);
  return {
    x,
    y,
    width: Math.max(0, width - x - Math.max(0, padding.right)),
    height: Math.max(0, height - y - Math.max(0, padding.bottom)),
  };
}

/** Draws an alpha checkerboard pattern (used only in preview when background is transparent). */
export function drawCheckerboard(
  ctx: CanvasContext2D,
  width: number,
  height: number,
  cellSize = 16,
  colorA = '#1a1a24',
  colorB = '#12121a',
): void {
  const size = Math.max(4, Math.round(cellSize));
  ctx.save();
  ctx.fillStyle = colorB;
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = colorA;
  for (let y = 0; y < height; y += size) {
    const row = Math.floor(y / size);
    const startX = row % 2 === 0 ? 0 : size;
    for (let x = startX; x < width; x += size * 2) {
      ctx.fillRect(x, y, Math.min(size, width - x), Math.min(size, height - y));
    }
  }
  ctx.restore();
}

function drawCoverOrContain(
  ctx: CanvasContext2D,
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  destW: number,
  destH: number,
  mode: 'cover' | 'contain',
): void {
  if (srcW <= 0 || srcH <= 0 || destW <= 0 || destH <= 0) return;
  const scale =
    mode === 'cover' ? Math.max(destW / srcW, destH / srcH) : Math.min(destW / srcW, destH / srcH);
  const drawW = srcW * scale;
  const drawH = srcH * scale;
  const dx = (destW - drawW) / 2;
  const dy = (destH - drawH) / 2;
  ctx.drawImage(source, 0, 0, srcW, srcH, dx, dy, drawW, drawH);
}

/** Renders the canvas background definition across (0, 0, width, height). */
export function renderBackground(
  ctx: CanvasContext2D,
  background: BackgroundDefinition,
  width: number,
  height: number,
  options: BackgroundRenderOptions = {},
): void {
  if (width <= 0 || height <= 0) return;

  ctx.save();
  switch (background.type) {
    case 'transparent': {
      if (options.includeCheckerboard) {
        drawCheckerboard(
          ctx,
          width,
          height,
          options.checkerSize ?? 16,
          options.checkerColorA ?? '#1f1f2b',
          options.checkerColorB ?? '#14141d',
        );
      }
      break;
    }
    case 'solid': {
      ctx.fillStyle = background.color;
      ctx.fillRect(0, 0, width, height);
      break;
    }
    case 'linear-gradient': {
      const rad = degreesToRadians(background.angleDeg - 90);
      const cx = width / 2;
      const cy = height / 2;
      const halfLen = (Math.abs(width * Math.cos(rad)) + Math.abs(height * Math.sin(rad))) / 2;
      const grad = ctx.createLinearGradient(
        cx - Math.cos(rad) * halfLen,
        cy - Math.sin(rad) * halfLen,
        cx + Math.cos(rad) * halfLen,
        cy + Math.sin(rad) * halfLen,
      );
      for (const stop of background.stops) {
        grad.addColorStop(clampOpacity(stop.offset), stop.color);
      }
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);
      break;
    }
    case 'radial-gradient': {
      const cx = background.centerX * width;
      const cy = background.centerY * height;
      const r = Math.max(1, background.radius * Math.max(width, height));
      const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
      for (const stop of background.stops) {
        grad.addColorStop(clampOpacity(stop.offset), stop.color);
      }
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);
      break;
    }
    case 'texture': {
      if (background.baseColor) {
        ctx.fillStyle = background.baseColor;
        ctx.fillRect(0, 0, width, height);
      }
      const tex =
        lookupAsset(options.textures, background.textureId) ??
        lookupAsset(options.assets, background.textureId);
      if (tex) {
        const size = getSourceSize(tex);
        ctx.globalAlpha = clampOpacity(background.opacity);
        if (background.scale === 1 && size.width >= width && size.height >= height) {
          drawCoverOrContain(ctx, tex, size.width, size.height, width, height, 'cover');
        } else if (size.width > 0 && size.height > 0) {
          const tileW = Math.max(8, size.width * background.scale);
          const tileH = Math.max(8, size.height * background.scale);
          for (let y = 0; y < height; y += tileH) {
            for (let x = 0; x < width; x += tileW) {
              ctx.drawImage(tex, 0, 0, size.width, size.height, x, y, tileW, tileH);
            }
          }
        }
      }
      break;
    }
    case 'image': {
      if (options.includeCheckerboard) {
        drawCheckerboard(ctx, width, height, options.checkerSize ?? 16);
      }
      const img = lookupAsset(options.assets, background.assetId);
      if (!img) break;
      const size = getSourceSize(img);
      ctx.globalAlpha = clampOpacity(background.opacity);
      if (background.blur && background.blur > 0) {
        setCanvasFilter(ctx, `blur(${background.blur}px)`);
      }
      if (background.fit === 'tile') {
        if (size.width > 0 && size.height > 0) {
          const pattern = ctx.createPattern(img, 'repeat');
          if (pattern) {
            ctx.fillStyle = pattern;
            ctx.fillRect(0, 0, width, height);
          } else {
            for (let y = 0; y < height; y += size.height) {
              for (let x = 0; x < width; x += size.width) {
                ctx.drawImage(img, x, y);
              }
            }
          }
        }
      } else {
        drawCoverOrContain(ctx, img, size.width, size.height, width, height, background.fit);
      }
      break;
    }
  }
  ctx.restore();
}
