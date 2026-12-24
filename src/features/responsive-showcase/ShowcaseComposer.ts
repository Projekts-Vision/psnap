import type { Dimensions, Rectangle } from '@/domain/capture';
import {
  createStudioDocument,
  type BackgroundDefinition,
  type FrameKind,
  type FrameLayer,
  type ImageLayer,
  type ShadowStyle,
  type StudioDocument,
  type StudioLayer,
} from '@/domain/documents';
import { getFrameContentRect } from '@/editor/layers/FrameRenderer';
import { createId } from '@/shared/utilities';

export type ShowcaseTemplateId =
  | 'side-by-side'
  | 'overlapping'
  | 'desktop-mobile'
  | 'desktop-tablet-mobile'
  | 'stacked'
  | 'freeform';

export interface ShowcaseTemplateSpec {
  readonly id: ShowcaseTemplateId;
  readonly name: string;
  readonly description: string;
  readonly recommendedCount: number;
}

export const SHOWCASE_TEMPLATES: readonly ShowcaseTemplateSpec[] = [
  {
    id: 'side-by-side',
    name: 'Side by Side',
    description: 'Clean horizontal lineup centered on the canvas.',
    recommendedCount: 2,
  },
  {
    id: 'overlapping',
    name: 'Overlapping Deck',
    description: 'Staggered depth stack with progressive elevation shadows.',
    recommendedCount: 3,
  },
  {
    id: 'desktop-mobile',
    name: 'Desktop + Mobile',
    description: 'Hero desktop frame anchored with an overlapping phone preview.',
    recommendedCount: 2,
  },
  {
    id: 'desktop-tablet-mobile',
    name: 'Desktop / Tablet / Mobile',
    description: 'Balanced three-viewport responsive presentation.',
    recommendedCount: 3,
  },
  {
    id: 'stacked',
    name: 'Stacked Column',
    description: 'Vertical editorial flow suited for long-form case studies.',
    recommendedCount: 2,
  },
  {
    id: 'freeform',
    name: 'Freeform Spread',
    description: 'Non-overlapping starter grid ready for manual arrangement.',
    recommendedCount: 3,
  },
];

export interface FrameAssetSpec {
  readonly kind: Exclude<FrameKind, 'window-minimal' | 'none'>;
  readonly assetPathDark: string;
  readonly assetPathLight: string;
  readonly viewBox: Dimensions;
  readonly viewportSlot: Rectangle;
  readonly chromeHeight: number;
  readonly borderRadius: number;
  readonly padding: number;
}

/**
 * Geometry derived directly from original vector SVG frames under public/frames/.
 */
export const FRAME_SPECS: Readonly<Record<FrameAssetSpec['kind'], FrameAssetSpec>> = {
  browser: {
    kind: 'browser',
    assetPathDark: '/frames/browser-dark.svg',
    assetPathLight: '/frames/browser-light.svg',
    viewBox: { width: 1280, height: 764 },
    viewportSlot: { x: 0, y: 44, width: 1280, height: 720 },
    chromeHeight: 44,
    borderRadius: 14,
    padding: 0,
  },
  desktop: {
    kind: 'desktop',
    assetPathDark: '/frames/desktop-frame.svg',
    assetPathLight: '/frames/desktop-frame.svg',
    viewBox: { width: 1320, height: 820 },
    viewportSlot: { x: 20, y: 24, width: 1280, height: 720 },
    chromeHeight: 24,
    borderRadius: 20,
    padding: 20,
  },
  tablet: {
    kind: 'tablet',
    assetPathDark: '/frames/tablet-frame.svg',
    assetPathLight: '/frames/tablet-frame.svg',
    viewBox: { width: 824, height: 1080 },
    viewportSlot: { x: 28, y: 28, width: 768, height: 1024 },
    chromeHeight: 0,
    borderRadius: 38,
    padding: 28,
  },
  mobile: {
    kind: 'mobile',
    assetPathDark: '/frames/mobile-frame.svg',
    assetPathLight: '/frames/mobile-frame.svg',
    viewBox: { width: 426, height: 880 },
    viewportSlot: { x: 18, y: 18, width: 390, height: 844 },
    chromeHeight: 0,
    borderRadius: 48,
    padding: 18,
  },
};

export interface ShowcaseCaptureItem {
  readonly id: string;
  readonly label: string;
  readonly presetId?: string;
  readonly assetId: string;
  readonly cssDimensions: Dimensions;
  readonly pixelDimensions: Dimensions;
  readonly devicePixelRatio: number;
  readonly frameKind?: FrameKind;
  readonly sourceUrl?: string;
  readonly mobile?: boolean;
}

export interface ShowcaseComposeInput {
  readonly name?: string;
  readonly templateId: ShowcaseTemplateId;
  readonly captures: readonly ShowcaseCaptureItem[];
  readonly background?: BackgroundDefinition;
  readonly frameTheme?: 'dark' | 'light';
  readonly defaultFrameKind?: FrameKind;
  readonly padding?: number;
  readonly gap?: number;
  readonly showAddressLabel?: boolean;
  readonly maxCanvasWidth?: number;
  readonly now?: number;
}

interface PlacedDeviceMetrics {
  readonly item: ShowcaseCaptureItem;
  readonly frameKind: FrameKind;
  readonly chromeTop: number;
  readonly framePad: number;
  readonly frameWidth: number;
  readonly frameHeight: number;
  readonly borderRadius: number;
}

interface DevicePlacement {
  readonly metrics: PlacedDeviceMetrics;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly shadow: ShadowStyle;
}

const DEFAULT_BACKGROUND: BackgroundDefinition = {
  type: 'linear-gradient',
  angleDeg: 135,
  stops: [
    { offset: 0, color: '#0c0c11' },
    { offset: 0.55, color: '#13131b' },
    { offset: 1, color: '#211c33' },
  ],
};

function makeShadow(depth: 1 | 2 | 3): ShadowStyle {
  if (depth === 1) {
    return { color: 'rgba(0, 0, 0, 0.36)', offsetX: 0, offsetY: 16, blur: 36, spread: -8 };
  }
  if (depth === 2) {
    return { color: 'rgba(0, 0, 0, 0.48)', offsetX: 0, offsetY: 24, blur: 52, spread: -10 };
  }
  return { color: 'rgba(0, 0, 0, 0.62)', offsetX: 0, offsetY: 32, blur: 68, spread: -12 };
}

export function inferFrameKind(cssDimensions: Dimensions, mobile?: boolean): FrameKind {
  if (mobile && cssDimensions.width <= 520) return 'mobile';
  if (cssDimensions.width <= 520) return 'mobile';
  if (cssDimensions.width <= 1040 && cssDimensions.height >= cssDimensions.width * 0.9) {
    return 'tablet';
  }
  return 'browser';
}

function formatAddressLabel(sourceUrl?: string): string | undefined {
  if (!sourceUrl) return undefined;
  try {
    const parsed = new URL(sourceUrl);
    return parsed.hostname.replace(/^www\./i, '');
  } catch {
    return sourceUrl.slice(0, 64);
  }
}

function computeDeviceMetrics(
  item: ShowcaseCaptureItem,
  defaultFrameKind?: FrameKind,
): PlacedDeviceMetrics {
  const frameKind =
    item.frameKind ?? defaultFrameKind ?? inferFrameKind(item.cssDimensions, item.mobile);
  const viewW = Math.max(120, Math.round(item.cssDimensions.width));
  const viewH = Math.max(120, Math.round(item.cssDimensions.height));

  if (frameKind === 'none') {
    return {
      item,
      frameKind,
      chromeTop: 0,
      framePad: 0,
      frameWidth: viewW,
      frameHeight: viewH,
      borderRadius: 10,
    };
  }
  if (frameKind === 'window-minimal') {
    return {
      item,
      frameKind,
      chromeTop: 28,
      framePad: 0,
      frameWidth: viewW,
      frameHeight: viewH + 28,
      borderRadius: 12,
    };
  }

  const spec = FRAME_SPECS[frameKind];

  // Invert procedural FrameRenderer bezel/chin/stand insets so inner screen well matches viewW x viewH.
  if (frameKind === 'browser') {
    return {
      item,
      frameKind,
      chromeTop: 44,
      framePad: 0,
      frameWidth: viewW,
      frameHeight: viewH + 44,
      borderRadius: spec.borderRadius,
    };
  }
  if (frameKind === 'desktop') {
    const bezel = Math.max(12, Math.min(28, Math.round((viewW + 40) * 0.018)));
    const chin = Math.max(24, Math.round(bezel * 1.6));
    const bodyH = viewH + bezel + chin;
    const frameHeight = Math.max(bodyH + 28, Math.ceil(bodyH / 0.92));
    return {
      item,
      frameKind,
      chromeTop: bezel,
      framePad: 0,
      frameWidth: viewW + bezel * 2,
      frameHeight,
      borderRadius: spec.borderRadius,
    };
  }
  if (frameKind === 'tablet') {
    const bezelX = Math.max(18, Math.round((viewW + 40) * 0.032));
    const bezelY = Math.max(22, Math.round((viewH + 48) * 0.032));
    return {
      item,
      frameKind,
      chromeTop: bezelY,
      framePad: 0,
      frameWidth: viewW + bezelX * 2,
      frameHeight: viewH + bezelY * 2,
      borderRadius: spec.borderRadius,
    };
  }

  // mobile: match FrameRenderer speaker topInset (bezel + 14) and home-bar bottomInset (bezel + 12)
  const mobileBezel = Math.max(12, Math.round((viewW + 28) * 0.038));
  return {
    item,
    frameKind,
    chromeTop: mobileBezel + 14,
    framePad: 0,
    frameWidth: viewW + mobileBezel * 2,
    frameHeight: viewH + mobileBezel * 2 + 26,
    borderRadius: spec.borderRadius,
  };
}

function classifyByWidth(metrics: readonly PlacedDeviceMetrics[]): {
  desktop: PlacedDeviceMetrics | undefined;
  tablet: PlacedDeviceMetrics | undefined;
  mobile: PlacedDeviceMetrics | undefined;
  others: PlacedDeviceMetrics[];
} {
  const sorted = [...metrics].sort(
    (a, b) => b.item.cssDimensions.width - a.item.cssDimensions.width,
  );
  const desktop = sorted[0];
  const mobile =
    sorted.length >= 2
      ? ([...sorted].reverse().find((m) => m.frameKind === 'mobile' && m !== desktop) ??
        sorted[sorted.length - 1])
      : undefined;
  const tablet = sorted.find((m) => m !== desktop && m !== mobile);
  const used = new Set([desktop, tablet, mobile].filter(Boolean));
  const others = sorted.filter((m) => !used.has(m));
  return { desktop, tablet, mobile, others };
}

function layoutSideBySide(
  metrics: readonly PlacedDeviceMetrics[],
  padding: number,
  gap: number,
): { placements: DevicePlacement[]; canvas: Dimensions } {
  const targetH = Math.min(920, Math.max(420, Math.max(...metrics.map((m) => m.frameHeight))));
  const scaled = metrics.map((m) => {
    const scale = Math.min(1, targetH / m.frameHeight);
    return {
      metrics: m,
      scale,
      width: Math.round(m.frameWidth * scale),
      height: Math.round(m.frameHeight * scale),
    };
  });

  const maxH = Math.max(...scaled.map((s) => s.height));
  let cursorX = padding;
  const placements: DevicePlacement[] = scaled.map((s) => {
    const placement: DevicePlacement = {
      metrics: s.metrics,
      x: cursorX,
      y: padding + Math.round((maxH - s.height) / 2),
      width: s.width,
      height: s.height,
      scale: s.scale,
      shadow: makeShadow(1),
    };
    cursorX += s.width + gap;
    return placement;
  });

  return {
    placements,
    canvas: {
      width: Math.max(640, cursorX - gap + padding),
      height: Math.max(420, maxH + padding * 2),
    },
  };
}

function layoutOverlapping(
  metrics: readonly PlacedDeviceMetrics[],
  padding: number,
): { placements: DevicePlacement[]; canvas: Dimensions } {
  const baseScale = Math.min(1, 780 / Math.max(...metrics.map((m) => m.frameHeight)));
  const stepX = metrics.length > 1 ? Math.round(240 / Math.max(1, metrics.length - 1)) + 90 : 0;
  const stepY = 48;

  let maxRight = 0;
  let maxBottom = 0;
  const placements: DevicePlacement[] = metrics.map((m, idx) => {
    const scale = Math.min(1, baseScale * (idx === 0 ? 1 : Math.max(0.76, 1 - idx * 0.06)));
    const width = Math.round(m.frameWidth * scale);
    const height = Math.round(m.frameHeight * scale);
    const x = padding + idx * stepX;
    const y = padding + idx * stepY;
    maxRight = Math.max(maxRight, x + width);
    maxBottom = Math.max(maxBottom, y + height);
    const depth = Math.min(3, idx + 1) as 1 | 2 | 3;
    return { metrics: m, x, y, width, height, scale, shadow: makeShadow(depth) };
  });

  return {
    placements,
    canvas: { width: maxRight + padding, height: maxBottom + padding },
  };
}

function layoutDesktopMobile(
  metrics: readonly PlacedDeviceMetrics[],
  padding: number,
): { placements: DevicePlacement[]; canvas: Dimensions } {
  const { desktop, mobile, tablet, others } = classifyByWidth(metrics);
  if (!desktop || !mobile) {
    return layoutSideBySide(metrics, padding, 48);
  }

  const desktopScale = Math.min(1, 1180 / desktop.frameWidth, 780 / desktop.frameHeight);
  const dW = Math.round(desktop.frameWidth * desktopScale);
  const dH = Math.round(desktop.frameHeight * desktopScale);

  const mobileTargetH = Math.round(dH * 0.82);
  const mobileScale = Math.min(1, mobileTargetH / mobile.frameHeight);
  const mW = Math.round(mobile.frameWidth * mobileScale);
  const mH = Math.round(mobile.frameHeight * mobileScale);

  const mX = padding + dW - Math.round(mW * 0.52);
  const mY = padding + dH - Math.round(mH * 0.86);

  const placements: DevicePlacement[] = [
    {
      metrics: desktop,
      x: padding,
      y: padding,
      width: dW,
      height: dH,
      scale: desktopScale,
      shadow: makeShadow(1),
    },
    {
      metrics: mobile,
      x: mX,
      y: Math.max(padding, mY),
      width: mW,
      height: mH,
      scale: mobileScale,
      shadow: makeShadow(3),
    },
  ];

  // Append any extra captures neatly to the right so nothing is silently dropped.
  const extras = [tablet, ...others].filter((m): m is PlacedDeviceMetrics => Boolean(m));
  let cursorX = Math.max(padding + dW, mX + mW) + 48;
  let maxBottom = Math.max(padding + dH, Math.max(padding, mY) + mH);
  for (const extra of extras) {
    const scale = Math.min(1, dH / extra.frameHeight);
    const width = Math.round(extra.frameWidth * scale);
    const height = Math.round(extra.frameHeight * scale);
    placements.push({
      metrics: extra,
      x: cursorX,
      y: padding,
      width,
      height,
      scale,
      shadow: makeShadow(2),
    });
    cursorX += width + 40;
    maxBottom = Math.max(maxBottom, padding + height);
  }

  return {
    placements,
    canvas: {
      width: (extras.length > 0 ? cursorX - 40 : Math.max(padding + dW, mX + mW)) + padding,
      height: maxBottom + padding,
    },
  };
}

function layoutDesktopTabletMobile(
  metrics: readonly PlacedDeviceMetrics[],
  padding: number,
): { placements: DevicePlacement[]; canvas: Dimensions } {
  const { desktop, tablet, mobile, others } = classifyByWidth(metrics);
  if (!desktop || !tablet || !mobile) {
    return layoutDesktopMobile(metrics, padding);
  }

  const dScale = Math.min(1, 1140 / desktop.frameWidth, 740 / desktop.frameHeight);
  const dW = Math.round(desktop.frameWidth * dScale);
  const dH = Math.round(desktop.frameHeight * dScale);

  const tScale = Math.min(1, (dH * 0.88) / tablet.frameHeight);
  const tW = Math.round(tablet.frameWidth * tScale);
  const tH = Math.round(tablet.frameHeight * tScale);

  const mScale = Math.min(1, (dH * 0.68) / mobile.frameHeight);
  const mW = Math.round(mobile.frameWidth * mScale);
  const mH = Math.round(mobile.frameHeight * mScale);

  const dX = padding;
  const dY = padding;
  const tX = dX + dW - Math.round(tW * 0.36);
  const tY = dY + dH - Math.round(tH * 0.9);
  const mX = tX + tW - Math.round(mW * 0.44);
  const mY = dY + dH - Math.round(mH * 0.84);

  const placements: DevicePlacement[] = [
    { metrics: desktop, x: dX, y: dY, width: dW, height: dH, scale: dScale, shadow: makeShadow(1) },
    {
      metrics: tablet,
      x: tX,
      y: Math.max(padding, tY),
      width: tW,
      height: tH,
      scale: tScale,
      shadow: makeShadow(2),
    },
    {
      metrics: mobile,
      x: mX,
      y: Math.max(padding, mY),
      width: mW,
      height: mH,
      scale: mScale,
      shadow: makeShadow(3),
    },
  ];

  let maxRight = Math.max(dX + dW, tX + tW, mX + mW);
  let maxBottom = Math.max(dY + dH, Math.max(padding, tY) + tH, Math.max(padding, mY) + mH);
  for (const extra of others) {
    const scale = Math.min(1, (dH * 0.75) / extra.frameHeight);
    const width = Math.round(extra.frameWidth * scale);
    const height = Math.round(extra.frameHeight * scale);
    placements.push({
      metrics: extra,
      x: maxRight + 40,
      y: padding,
      width,
      height,
      scale,
      shadow: makeShadow(1),
    });
    maxRight += 40 + width;
    maxBottom = Math.max(maxBottom, padding + height);
  }

  return {
    placements,
    canvas: { width: maxRight + padding, height: maxBottom + padding },
  };
}

function layoutStacked(
  metrics: readonly PlacedDeviceMetrics[],
  padding: number,
  gap: number,
): { placements: DevicePlacement[]; canvas: Dimensions } {
  const maxAllowedW = 1280;
  const scaled = metrics.map((m) => {
    const scale = Math.min(1, maxAllowedW / m.frameWidth);
    return {
      metrics: m,
      scale,
      width: Math.round(m.frameWidth * scale),
      height: Math.round(m.frameHeight * scale),
    };
  });
  const maxW = Math.max(...scaled.map((s) => s.width));
  let cursorY = padding;
  const placements: DevicePlacement[] = scaled.map((s) => {
    const placement: DevicePlacement = {
      metrics: s.metrics,
      x: padding + Math.round((maxW - s.width) / 2),
      y: cursorY,
      width: s.width,
      height: s.height,
      scale: s.scale,
      shadow: makeShadow(1),
    };
    cursorY += s.height + gap;
    return placement;
  });
  return {
    placements,
    canvas: { width: maxW + padding * 2, height: cursorY - gap + padding },
  };
}

function layoutFreeform(
  metrics: readonly PlacedDeviceMetrics[],
  padding: number,
  gap: number,
): { placements: DevicePlacement[]; canvas: Dimensions } {
  const cols = metrics.length <= 2 ? metrics.length : Math.ceil(Math.sqrt(metrics.length));
  const cellMaxW = 760;
  const cellMaxH = 560;
  const placements: DevicePlacement[] = [];

  let maxRight = 0;
  let maxBottom = 0;
  let rowY = padding;
  for (let rowStart = 0; rowStart < metrics.length; rowStart += cols) {
    const row = metrics.slice(rowStart, rowStart + cols);
    let cursorX = padding;
    let rowH = 0;
    row.forEach((m, colIdx) => {
      const scale = Math.min(1, cellMaxW / m.frameWidth, cellMaxH / m.frameHeight);
      const width = Math.round(m.frameWidth * scale);
      const height = Math.round(m.frameHeight * scale);
      const driftY = colIdx % 2 === 1 ? 24 : 0;
      placements.push({
        metrics: m,
        x: cursorX,
        y: rowY + driftY,
        width,
        height,
        scale,
        shadow: makeShadow(2),
      });
      cursorX += width + gap;
      rowH = Math.max(rowH, height + driftY);
      maxRight = Math.max(maxRight, cursorX - gap);
      maxBottom = Math.max(maxBottom, rowY + driftY + height);
    });
    rowY += rowH + gap;
  }

  return {
    placements,
    canvas: { width: maxRight + padding, height: maxBottom + padding },
  };
}

function normalizeToMaxCanvasWidth(
  placements: readonly DevicePlacement[],
  canvas: Dimensions,
  padding: number,
  maxCanvasWidth: number,
): { placements: DevicePlacement[]; canvas: Dimensions } {
  if (canvas.width <= maxCanvasWidth) {
    return { placements: [...placements], canvas };
  }
  const factor = (maxCanvasWidth - padding * 2) / Math.max(1, canvas.width - padding * 2);
  const scaled = placements.map((p) => ({
    ...p,
    x: padding + Math.round((p.x - padding) * factor),
    y: padding + Math.round((p.y - padding) * factor),
    width: Math.max(40, Math.round(p.width * factor)),
    height: Math.max(40, Math.round(p.height * factor)),
    scale: p.scale * factor,
  }));
  return {
    placements: scaled,
    canvas: {
      width: maxCanvasWidth,
      height: Math.max(360, padding * 2 + Math.round((canvas.height - padding * 2) * factor)),
    },
  };
}

function buildLayersFromPlacements(
  placements: readonly DevicePlacement[],
  frameTheme: 'dark' | 'light',
  showAddressLabel: boolean,
  templateId: ShowcaseTemplateId,
): StudioLayer[] {
  const layers: StudioLayer[] = [];

  for (const placement of placements) {
    const { metrics } = placement;
    const { item, frameKind } = metrics;
    const chromeTop =
      frameKind === 'browser'
        ? Math.max(28, Math.round(metrics.chromeTop * placement.scale))
        : frameKind === 'window-minimal'
          ? Math.max(20, Math.round(metrics.chromeTop * placement.scale))
          : 0;
    const imageId = createId('img');
    const addressLabel = showAddressLabel ? formatAddressLabel(item.sourceUrl) : undefined;
    const frameMeta = {
      showcaseTemplate: templateId,
      showcaseDeviceId: item.id,
      cssWidth: item.cssDimensions.width,
      cssHeight: item.cssDimensions.height,
      devicePixelRatio: item.devicePixelRatio,
    };

    if (frameKind === 'none') {
      const standaloneImage: ImageLayer = {
        id: imageId,
        type: 'image',
        name: item.label,
        visible: true,
        locked: false,
        opacity: 1,
        transform: {
          x: placement.x,
          y: placement.y,
          width: placement.width,
          height: placement.height,
          rotation: 0,
          scaleX: 1,
          scaleY: 1,
        },
        borderRadius: Math.max(4, Math.round(metrics.borderRadius * placement.scale)),
        shadow: placement.shadow,
        assetId: item.assetId,
        fit: 'cover',
        metadata: frameMeta,
      };
      layers.push(standaloneImage);
      continue;
    }

    const frameId = createId('frame');
    const isLight = frameTheme === 'light';
    const frameLayer: FrameLayer = {
      id: frameId,
      type: 'frame',
      name: `${item.label} Frame`,
      visible: true,
      locked: false,
      opacity: 1,
      transform: {
        x: placement.x,
        y: placement.y,
        width: placement.width,
        height: placement.height,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
      },
      borderRadius: Math.max(8, Math.round(metrics.borderRadius * placement.scale)),
      shadow: placement.shadow,
      frameKind,
      theme: frameTheme,
      title: item.label,
      addressLabel,
      backgroundColor: isLight ? '#F2F2F7' : '#13131B',
      borderColor: isLight ? 'rgba(14, 14, 20, 0.16)' : 'rgba(255, 255, 255, 0.14)',
      chromeHeight: chromeTop,
      padding: 0,
      showControls: frameKind === 'browser' || frameKind === 'window-minimal',
      childLayerIds: [imageId],
      metadata: {
        ...frameMeta,
        frameSvgAsset:
          frameKind === 'window-minimal'
            ? ''
            : isLight
              ? FRAME_SPECS[frameKind].assetPathLight
              : FRAME_SPECS[frameKind].assetPathDark,
      },
    };

    // Align child viewport screenshot directly to FrameRenderer's procedural screen cutout.
    const innerRect = getFrameContentRect(frameLayer);

    const imageLayer: ImageLayer = {
      id: imageId,
      type: 'image',
      name: item.label,
      visible: true,
      locked: false,
      opacity: 1,
      parentId: frameId,
      transform: {
        x: Math.round(placement.x + innerRect.x),
        y: Math.round(placement.y + innerRect.y),
        width: Math.max(16, Math.round(innerRect.width)),
        height: Math.max(16, Math.round(innerRect.height)),
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
      },
      borderRadius:
        frameKind === 'mobile'
          ? Math.max(8, Math.round((frameLayer.borderRadius ?? 36) - 10))
          : frameKind === 'tablet'
            ? Math.max(6, Math.round((frameLayer.borderRadius ?? 24) - 12))
            : frameKind === 'desktop'
              ? 4
              : 0,
      assetId: item.assetId,
      fit: 'cover',
      metadata: frameMeta,
    };

    // Frame sits beneath its viewport image so both layers remain individually selectable & editable.
    layers.push(frameLayer, imageLayer);
  }

  return layers;
}

/**
 * Composes an editable StudioDocument from multi-viewport captures across all 6 spec templates.
 */
export function composeShowcaseDocument(input: ShowcaseComposeInput): StudioDocument {
  const padding = Math.max(0, input.padding ?? 72);
  const gap = Math.max(12, input.gap ?? 48);
  const frameTheme = input.frameTheme ?? 'dark';
  const showAddressLabel = input.showAddressLabel ?? true;
  const maxCanvasWidth = Math.max(960, input.maxCanvasWidth ?? 2400);

  if (input.captures.length === 0) {
    return createStudioDocument({
      name: input.name ?? 'Responsive Showcase',
      width: 1440,
      height: 900,
      background: input.background ?? DEFAULT_BACKGROUND,
      layers: [],
      now: input.now,
    });
  }

  const metrics = input.captures.map((item) => computeDeviceMetrics(item, input.defaultFrameKind));

  let rawLayout: { placements: DevicePlacement[]; canvas: Dimensions };
  switch (input.templateId) {
    case 'side-by-side':
      rawLayout = layoutSideBySide(metrics, padding, gap);
      break;
    case 'overlapping':
      rawLayout = layoutOverlapping(metrics, padding);
      break;
    case 'desktop-mobile':
      rawLayout = layoutDesktopMobile(metrics, padding);
      break;
    case 'desktop-tablet-mobile':
      rawLayout = layoutDesktopTabletMobile(metrics, padding);
      break;
    case 'stacked':
      rawLayout = layoutStacked(metrics, padding, gap);
      break;
    case 'freeform':
      rawLayout = layoutFreeform(metrics, padding, gap);
      break;
  }

  const normalized = normalizeToMaxCanvasWidth(
    rawLayout.placements,
    rawLayout.canvas,
    padding,
    maxCanvasWidth,
  );
  const layers = buildLayersFromPlacements(
    normalized.placements,
    frameTheme,
    showAddressLabel,
    input.templateId,
  );

  return createStudioDocument({
    name:
      input.name ??
      `Responsive Showcase — ${SHOWCASE_TEMPLATES.find((t) => t.id === input.templateId)?.name ?? input.templateId}`,
    width: normalized.canvas.width,
    height: normalized.canvas.height,
    background: input.background ?? DEFAULT_BACKGROUND,
    layers,
    now: input.now,
  });
}
