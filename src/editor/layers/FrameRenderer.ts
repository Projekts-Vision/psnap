import type { FrameLayer } from '@/domain/documents';
import {
  type CanvasContext2D,
  type Point2D,
  type Rect2D,
  applyLayerTransform,
  clampOpacity,
  pointInRect,
  traceRoundedRect,
  worldToLocal,
} from './geometry';
import { applyShadowStyle, clearShadow } from './types';

interface FramePalette {
  shell: string;
  bar: string;
  border: string;
  pillBg: string;
  text: string;
  muted: string;
  dotColors: [string, string, string];
}

function getFramePalette(layer: FrameLayer): FramePalette {
  const isLight = layer.theme === 'light';
  const base: FramePalette = isLight
    ? {
        shell: '#F5F5F8',
        bar: '#ECECF1',
        border: '#D4D4DF',
        pillBg: '#FFFFFF',
        text: '#1C1C24',
        muted: '#6B6B7E',
        dotColors: ['#FF5F57', '#FEBC2E', '#28C840'],
      }
    : {
        shell: '#13131b',
        bar: '#1a1a24',
        border: '#2e2e3e',
        pillBg: '#0c0c11',
        text: '#F4F4F8',
        muted: '#9A9AAE',
        dotColors: ['#FF5F57', '#FEBC2E', '#28C840'],
      };

  if (layer.theme === 'custom') {
    if (layer.backgroundColor) {
      base.shell = layer.backgroundColor;
      base.bar = layer.backgroundColor;
    }
    if (layer.borderColor) {
      base.border = layer.borderColor;
    }
  } else {
    if (layer.backgroundColor) base.shell = layer.backgroundColor;
    if (layer.borderColor) base.border = layer.borderColor;
  }
  return base;
}

/** Returns the inner viewport rectangle (in layer-local coordinates) where child content sits. */
export function getFrameContentRect(layer: FrameLayer): Rect2D {
  const { width, height } = layer.transform;
  const pad = Math.max(0, layer.padding);
  switch (layer.frameKind) {
    case 'none':
      return {
        x: pad,
        y: pad,
        width: Math.max(0, width - pad * 2),
        height: Math.max(0, height - pad * 2),
      };
    case 'browser':
    case 'window-minimal': {
      const defaultChrome = layer.frameKind === 'browser' ? 40 : 28;
      const chromeH =
        layer.chromeHeight && layer.chromeHeight > 0 ? layer.chromeHeight : defaultChrome;
      return {
        x: pad,
        y: chromeH + pad,
        width: Math.max(0, width - pad * 2),
        height: Math.max(0, height - chromeH - pad * 2),
      };
    }
    case 'desktop': {
      const bezel = Math.max(12, Math.min(28, width * 0.018));
      const chin = Math.max(24, bezel * 1.6);
      const standH = Math.max(28, height * 0.08);
      return {
        x: bezel + pad,
        y: bezel + pad,
        width: Math.max(0, width - (bezel + pad) * 2),
        height: Math.max(0, height - bezel - chin - standH - pad * 2),
      };
    }
    case 'tablet': {
      const bezelX = Math.max(18, width * 0.032);
      const bezelY = Math.max(22, height * 0.032);
      return {
        x: bezelX + pad,
        y: bezelY + pad,
        width: Math.max(0, width - (bezelX + pad) * 2),
        height: Math.max(0, height - (bezelY + pad) * 2),
      };
    }
    case 'mobile': {
      const bezel = Math.max(12, width * 0.038);
      const topInset = bezel + 14;
      const bottomInset = bezel + 12;
      return {
        x: bezel + pad,
        y: topInset + pad,
        width: Math.max(0, width - (bezel + pad) * 2),
        height: Math.max(0, height - topInset - bottomInset - pad * 2),
      };
    }
  }
}

function drawElevationShadow(
  ctx: CanvasContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  fill: string,
  layer: FrameLayer,
): void {
  if (layer.shadow) {
    applyShadowStyle(ctx, layer.shadow);
    traceRoundedRect(ctx, x, y, w, h, r);
    ctx.fillStyle = fill;
    ctx.fill();
    clearShadow(ctx);
    return;
  }
  // Subtle two-stage procedural elevation shadow when no custom shadow is configured
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.36)';
  ctx.shadowBlur = 32;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 18;
  traceRoundedRect(ctx, x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.restore();
}

function drawWindowDots(
  ctx: CanvasContext2D,
  cx: number,
  cy: number,
  palette: FramePalette,
  isLight: boolean,
): void {
  const radius = 5;
  const gap = 17;
  for (let i = 0; i < 3; i++) {
    ctx.beginPath();
    ctx.arc(cx + i * gap, cy, radius, 0, Math.PI * 2);
    ctx.fillStyle = palette.dotColors[i] ?? (isLight ? '#D4D4DF' : '#3d3d4e');
    ctx.fill();
  }
}

function renderBrowserFrame(ctx: CanvasContext2D, layer: FrameLayer, p: FramePalette): void {
  const { width, height } = layer.transform;
  const r = layer.borderRadius ?? 12;
  const defaultChrome = layer.frameKind === 'browser' ? 40 : 28;
  const chromeH = layer.chromeHeight && layer.chromeHeight > 0 ? layer.chromeHeight : defaultChrome;

  drawElevationShadow(ctx, 0, 0, width, height, r, p.shell, layer);

  ctx.save();
  traceRoundedRect(ctx, 0, 0, width, height, r);
  ctx.clip();

  // Chrome top bar
  ctx.fillStyle = p.bar;
  ctx.fillRect(0, 0, width, chromeH);

  // Subtle divider line below bar
  ctx.strokeStyle = p.border;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, chromeH - 0.5);
  ctx.lineTo(width, chromeH - 0.5);
  ctx.stroke();

  if (layer.showControls) {
    drawWindowDots(ctx, 18, chromeH / 2, p, layer.theme === 'light');
  }

  // Address pill (browser only)
  if (layer.frameKind === 'browser') {
    const label = layer.addressLabel ?? layer.title ?? '';
    const leftOffset = layer.showControls ? 84 : 18;
    const pillW = Math.min(Math.max(120, width * 0.48), Math.max(80, width - leftOffset - 24));
    const pillH = Math.max(20, Math.min(24, chromeH - 14));
    const pillX = Math.max(leftOffset, (width - pillW) / 2);
    const pillY = (chromeH - pillH) / 2;

    traceRoundedRect(ctx, pillX, pillY, pillW, pillH, pillH / 2);
    ctx.fillStyle = p.pillBg;
    ctx.fill();
    ctx.strokeStyle = p.border;
    ctx.lineWidth = 1;
    ctx.stroke();

    if (label) {
      ctx.fillStyle = p.muted;
      ctx.font = '500 11px Outfit, system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.save();
      traceRoundedRect(ctx, pillX + 10, pillY, Math.max(0, pillW - 20), pillH, 0);
      ctx.clip();
      ctx.fillText(label, pillX + pillW / 2, pillY + pillH / 2 + 0.5);
      ctx.restore();
    }
  } else if (layer.title) {
    ctx.fillStyle = p.muted;
    ctx.font = '500 12px Outfit, system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(layer.title, width / 2, chromeH / 2 + 0.5);
  }
  ctx.restore();

  // Outer crisp hairline border
  traceRoundedRect(ctx, 0.5, 0.5, width - 1, height - 1, r);
  ctx.strokeStyle = p.border;
  ctx.lineWidth = 1;
  ctx.stroke();
}

function renderDesktopFrame(ctx: CanvasContext2D, layer: FrameLayer, p: FramePalette): void {
  const { width, height } = layer.transform;
  const standH = Math.max(28, height * 0.08);
  const bodyH = height - standH;
  const r = layer.borderRadius ?? 16;

  // Stand neck & base
  const neckW = Math.max(56, width * 0.12);
  const baseW = Math.max(120, width * 0.24);
  const baseH = Math.max(8, standH * 0.22);

  ctx.save();
  ctx.fillStyle = p.border;
  ctx.fillRect((width - neckW) / 2, bodyH - 2, neckW, standH - baseH + 4);
  traceRoundedRect(ctx, (width - baseW) / 2, height - baseH, baseW, baseH, baseH / 2);
  ctx.fillStyle = p.shell;
  ctx.fill();
  ctx.strokeStyle = p.border;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();

  drawElevationShadow(ctx, 0, 0, width, bodyH, r, p.shell, layer);
  traceRoundedRect(ctx, 0.5, 0.5, width - 1, bodyH - 1, r);
  ctx.strokeStyle = p.border;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Subtle webcam dot
  ctx.beginPath();
  ctx.arc(width / 2, Math.max(8, (height - bodyH) * 0.16), 2.5, 0, Math.PI * 2);
  ctx.fillStyle = p.border;
  ctx.fill();
}

function renderTabletFrame(ctx: CanvasContext2D, layer: FrameLayer, p: FramePalette): void {
  const { width, height } = layer.transform;
  const r = layer.borderRadius ?? 24;
  drawElevationShadow(ctx, 0, 0, width, height, r, p.shell, layer);
  traceRoundedRect(ctx, 0.5, 0.5, width - 1, height - 1, r);
  ctx.strokeStyle = p.border;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Screen cutout background
  const inner = getFrameContentRect(layer);
  traceRoundedRect(ctx, inner.x, inner.y, inner.width, inner.height, Math.max(6, r - 12));
  ctx.fillStyle = '#050507';
  ctx.fill();

  // Camera dot
  ctx.beginPath();
  ctx.arc(width / 2, inner.y / 2, 3, 0, Math.PI * 2);
  ctx.fillStyle = p.border;
  ctx.fill();
}

function renderMobileFrame(ctx: CanvasContext2D, layer: FrameLayer, p: FramePalette): void {
  const { width, height } = layer.transform;
  const r = layer.borderRadius ?? Math.min(36, width * 0.12);
  drawElevationShadow(ctx, 0, 0, width, height, r, p.shell, layer);
  traceRoundedRect(ctx, 0.5, 0.5, width - 1, height - 1, r);
  ctx.strokeStyle = p.border;
  ctx.lineWidth = 2;
  ctx.stroke();

  // Inner screen well
  const inner = getFrameContentRect(layer);
  traceRoundedRect(ctx, inner.x, inner.y, inner.width, inner.height, Math.max(8, r - 10));
  ctx.fillStyle = '#050507';
  ctx.fill();

  // Top generic speaker pill
  const speakerW = Math.min(64, width * 0.24);
  traceRoundedRect(ctx, (width - speakerW) / 2, Math.max(8, inner.y * 0.42), speakerW, 5, 2.5);
  ctx.fillStyle = p.border;
  ctx.fill();

  // Bottom home indicator bar
  const barW = Math.min(96, width * 0.34);
  traceRoundedRect(
    ctx,
    (width - barW) / 2,
    height - Math.max(9, (height - inner.y - inner.height) * 0.45),
    barW,
    4,
    2,
  );
  ctx.fillStyle = p.muted;
  ctx.globalAlpha *= 0.55;
  ctx.fill();
}

/** Procedurally renders an original generic vector browser/device frame. */
export function renderFrameLayer(ctx: CanvasContext2D, layer: FrameLayer): void {
  if (!layer.visible || layer.frameKind === 'none') return;
  const palette = getFramePalette(layer);

  ctx.save();
  applyLayerTransform(ctx, layer.transform);
  ctx.globalAlpha *= clampOpacity(layer.opacity);

  switch (layer.frameKind) {
    case 'browser':
    case 'window-minimal':
      renderBrowserFrame(ctx, layer, palette);
      break;
    case 'desktop':
      renderDesktopFrame(ctx, layer, palette);
      break;
    case 'tablet':
      renderTabletFrame(ctx, layer, palette);
      break;
    case 'mobile':
      renderMobileFrame(ctx, layer, palette);
      break;
  }

  ctx.restore();
}

export function hitTestFrameLayer(point: Point2D, layer: FrameLayer): boolean {
  if (!layer.visible) return false;
  const local = worldToLocal(point, layer.transform);
  return pointInRect(local, {
    x: 0,
    y: 0,
    width: layer.transform.width,
    height: layer.transform.height,
  });
}
