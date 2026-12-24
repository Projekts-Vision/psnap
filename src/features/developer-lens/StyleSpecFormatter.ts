import type { StudioLayer } from '@/domain/documents';
import type { ElementStyleSnapshot } from '@/messaging/contracts';
import { createId } from '@/shared';
import type {
  BoxSides,
  ContrastResult,
  CornerRadii,
  DevLensSpecSelection,
  ElementStyleMetrics,
  RgbaColor,
} from './types';
import { DEFAULT_DEV_LENS_SELECTION } from './types';

function clampChannel(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

function clampAlpha(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function roundPx(value: number): number {
  return Math.round(value * 100) / 100;
}

function fmtPx(value: number): string {
  const rounded = roundPx(value);
  return `${rounded}px`;
}

/** Parses #rgb/#rrggbb/#rrggbbaa, rgb(), rgba(), and space-separated rgb(r g b / a). */
export function parseColorToRgba(input: string): RgbaColor | null {
  const raw = input.trim().toLowerCase();
  if (!raw || raw === 'transparent') {
    return { r: 0, g: 0, b: 0, a: 0 };
  }

  if (raw.startsWith('#')) {
    const hex = raw.slice(1);
    if (hex.length === 3 || hex.length === 4) {
      const r = parseInt((hex[0] ?? '0').repeat(2), 16);
      const g = parseInt((hex[1] ?? '0').repeat(2), 16);
      const b = parseInt((hex[2] ?? '0').repeat(2), 16);
      const a = hex.length === 4 ? parseInt((hex[3] ?? 'f').repeat(2), 16) / 255 : 1;
      if ([r, g, b].some(Number.isNaN) || Number.isNaN(a)) return null;
      return { r, g, b, a };
    }
    if (hex.length === 6 || hex.length === 8) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      const a = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1;
      if ([r, g, b].some(Number.isNaN) || Number.isNaN(a)) return null;
      return { r, g, b, a };
    }
    return null;
  }

  const funcMatch = /^rgba?\(([^)]+)\)$/.exec(raw);
  if (funcMatch) {
    const inner = (funcMatch[1] ?? '').trim();
    const slashParts = inner.split('/');
    const rgbSegment = (slashParts[0] ?? '').replace(/,/g, ' ').trim();
    const parts = rgbSegment.split(/\s+/).filter(Boolean);
    if (parts.length < 3) return null;

    const r = Number(parts[0]);
    const g = Number(parts[1]);
    const b = Number(parts[2]);
    let a = 1;
    if (slashParts.length === 2) {
      const alphaStr = (slashParts[1] ?? '').trim();
      a = alphaStr.endsWith('%') ? Number(alphaStr.slice(0, -1)) / 100 : Number(alphaStr);
    } else if (parts.length >= 4) {
      const alphaStr = parts[3] ?? '1';
      a = alphaStr.endsWith('%') ? Number(alphaStr.slice(0, -1)) / 100 : Number(alphaStr);
    }

    if ([r, g, b, a].some((n) => !Number.isFinite(n))) return null;
    return {
      r: clampChannel(r),
      g: clampChannel(g),
      b: clampChannel(b),
      a: clampAlpha(a),
    };
  }

  return null;
}

export function rgbaToHex(rgba: RgbaColor): string {
  const toHex = (value: number): string =>
    clampChannel(value).toString(16).padStart(2, '0').toUpperCase();
  return `#${toHex(rgba.r)}${toHex(rgba.g)}${toHex(rgba.b)}`;
}

export function normalizeColorToHex(color: string, fallback = '#000000'): string {
  const parsed = parseColorToRgba(color);
  return parsed ? rgbaToHex(parsed) : fallback;
}

export function compositeRgbaOver(foreground: RgbaColor, background: RgbaColor): RgbaColor {
  const a = foreground.a + background.a * (1 - foreground.a);
  if (a <= 0) return { r: 0, g: 0, b: 0, a: 0 };
  return {
    r: (foreground.r * foreground.a + background.r * background.a * (1 - foreground.a)) / a,
    g: (foreground.g * foreground.a + background.g * background.a * (1 - foreground.a)) / a,
    b: (foreground.b * foreground.a + background.b * background.a * (1 - foreground.a)) / a,
    a,
  };
}

/** WCAG 2.1/2.2 sRGB relative luminance in [0, 1]. */
export function relativeLuminance(rgb: Pick<RgbaColor, 'r' | 'g' | 'b'>): number {
  const toLinear = (channel: number): number => {
    const normalized = Math.max(0, Math.min(255, channel)) / 255;
    return normalized <= 0.04045 ? normalized / 12.92 : Math.pow((normalized + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(rgb.r) + 0.7152 * toLinear(rgb.g) + 0.0722 * toLinear(rgb.b);
}

/** Computes WCAG contrast ratio between foreground and background colors. */
export function computeContrastRatio(foreground: string, background: string): ContrastResult {
  const whiteBackdrop: RgbaColor = { r: 255, g: 255, b: 255, a: 1 };
  const rawBg = parseColorToRgba(background) ?? whiteBackdrop;
  const effectiveBg = rawBg.a < 1 ? compositeRgbaOver(rawBg, whiteBackdrop) : rawBg;
  const rawFg = parseColorToRgba(foreground) ?? { r: 0, g: 0, b: 0, a: 1 };
  const effectiveFg = rawFg.a < 1 ? compositeRgbaOver(rawFg, effectiveBg) : rawFg;

  const l1 = relativeLuminance(effectiveFg);
  const l2 = relativeLuminance(effectiveBg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  const ratio = (lighter + 0.05) / (darker + 0.05);
  const rounded = Math.round(ratio * 100) / 100;

  const passesAAA = ratio >= 7;
  const passesAA = ratio >= 4.5;
  const passesAAALarge = ratio >= 4.5;
  const passesAALarge = ratio >= 3;

  let level: ContrastResult['level'] = 'Fail';
  if (passesAAA) level = 'AAA';
  else if (passesAA) level = 'AA';
  else if (passesAALarge) level = 'AA Large';

  return {
    ratio: rounded,
    formatted: `${rounded.toFixed(2)}:1`,
    passesAA,
    passesAALarge,
    passesAAA,
    passesAAALarge,
    level,
  };
}

export function formatBoxShorthand(sides: BoxSides): string {
  const t = roundPx(sides.top);
  const r = roundPx(sides.right);
  const b = roundPx(sides.bottom);
  const l = roundPx(sides.left);
  if (t === r && r === b && b === l) return `${t}px`;
  if (t === b && l === r) return `${t}px ${r}px`;
  if (l === r) return `${t}px ${r}px ${b}px`;
  return `${t}px ${r}px ${b}px ${l}px`;
}

export function formatRadiusShorthand(radii: CornerRadii): string {
  const tl = roundPx(radii.topLeft);
  const tr = roundPx(radii.topRight);
  const br = roundPx(radii.bottomRight);
  const bl = roundPx(radii.bottomLeft);
  if (tl === tr && tr === br && br === bl) return `${tl}px`;
  if (tl === br && tr === bl) return `${tl}px ${tr}px`;
  if (tr === bl) return `${tl}px ${tr}px ${br}px`;
  return `${tl}px ${tr}px ${br}px ${bl}px`;
}

export function formatLineHeight(lineHeight: number | string): string {
  if (typeof lineHeight === 'number') {
    return `${roundPx(lineHeight)}px`;
  }
  return lineHeight.trim() || 'normal';
}

export function formatCssSnippet(
  metrics: ElementStyleMetrics,
  selectionInput?: Partial<DevLensSpecSelection>,
): string {
  const selection: DevLensSpecSelection = { ...DEFAULT_DEV_LENS_SELECTION, ...selectionInput };
  const lines: string[] = [];

  if (selection.dimensions) {
    lines.push(`width: ${fmtPx(metrics.rect.width)};`);
    lines.push(`height: ${fmtPx(metrics.rect.height)};`);
  }

  if (selection.spacing) {
    const pad = formatBoxShorthand(metrics.padding);
    const mar = formatBoxShorthand(metrics.margin);
    if (pad !== '0px') lines.push(`padding: ${pad};`);
    if (mar !== '0px') lines.push(`margin: ${mar};`);
  }

  if (selection.border) {
    const bw = formatBoxShorthand(metrics.borderWidth);
    const br = formatRadiusShorthand(metrics.borderRadius);
    if (bw !== '0px') {
      const borderColor = metrics.borderColor
        ? normalizeColorToHex(metrics.borderColor)
        : 'currentColor';
      lines.push(`border-width: ${bw};`);
      lines.push(`border-color: ${borderColor};`);
    }
    if (br !== '0px') lines.push(`border-radius: ${br};`);
  }

  if (selection.typography) {
    lines.push(`font-family: ${metrics.fontFamily};`);
    lines.push(`font-size: ${fmtPx(metrics.fontSize)};`);
    lines.push(`font-weight: ${metrics.fontWeight};`);
    lines.push(`line-height: ${formatLineHeight(metrics.lineHeight)};`);
    if (metrics.letterSpacing !== undefined && metrics.letterSpacing !== 0) {
      lines.push(`letter-spacing: ${fmtPx(metrics.letterSpacing)};`);
    }
  }

  if (selection.colors) {
    lines.push(`color: ${normalizeColorToHex(metrics.color)};`);
    lines.push(`background-color: ${normalizeColorToHex(metrics.backgroundColor)};`);
  }

  if (selection.contrast) {
    const contrast = computeContrastRatio(metrics.color, metrics.backgroundColor);
    lines.push(`/* Contrast: ${contrast.formatted} (WCAG ${contrast.level}) */`);
  }

  return lines.join('\n');
}

function safeFiniteNumber(value: unknown, fallback = 0): number {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : fallback;
  }
  if (typeof value === 'string') {
    const parsed = parseFloat(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  }
  return fallback;
}

function parseCornerRadii(raw: string): CornerRadii {
  const parts = raw
    .split('/')[0]
    ?.trim()
    .split(/\s+/)
    .map((p) => safeFiniteNumber(p, 0))
    .filter((n) => n >= 0) ?? [0];
  const tl = parts[0] ?? 0;
  const tr = parts[1] ?? tl;
  const br = parts[2] ?? tl;
  const bl = parts[3] ?? tr;
  return { topLeft: tl, topRight: tr, bottomRight: br, bottomLeft: bl };
}

/** Safely converts a raw ElementStyleSnapshot from messaging into ElementStyleMetrics with zero NaNs. */
export function snapshotToStyleMetrics(snapshot: ElementStyleSnapshot): ElementStyleMetrics {
  const rawLineHeight = snapshot.lineHeight.trim();
  const numericLineHeight = rawLineHeight.endsWith('px')
    ? safeFiniteNumber(rawLineHeight, 0)
    : rawLineHeight && rawLineHeight !== 'normal'
      ? rawLineHeight
      : 'normal';

  const parsedWeight = Number(snapshot.fontWeight);
  const fontWeight: string | number =
    snapshot.fontWeight.trim() !== '' && Number.isFinite(parsedWeight)
      ? parsedWeight
      : snapshot.fontWeight || 400;

  return {
    id: snapshot.selector || snapshot.tagName || 'inspected-element',
    tagName: snapshot.tagName || 'div',
    selector: snapshot.selector || undefined,
    rect: {
      x: safeFiniteNumber(snapshot.rect.x, 0),
      y: safeFiniteNumber(snapshot.rect.y, 0),
      width: Math.max(0, safeFiniteNumber(snapshot.rect.width, 0)),
      height: Math.max(0, safeFiniteNumber(snapshot.rect.height, 0)),
    },
    margin: {
      top: safeFiniteNumber(snapshot.margin.top, 0),
      right: safeFiniteNumber(snapshot.margin.right, 0),
      bottom: safeFiniteNumber(snapshot.margin.bottom, 0),
      left: safeFiniteNumber(snapshot.margin.left, 0),
    },
    padding: {
      top: safeFiniteNumber(snapshot.padding.top, 0),
      right: safeFiniteNumber(snapshot.padding.right, 0),
      bottom: safeFiniteNumber(snapshot.padding.bottom, 0),
      left: safeFiniteNumber(snapshot.padding.left, 0),
    },
    borderWidth: { top: 0, right: 0, bottom: 0, left: 0 },
    borderRadius: parseCornerRadii(snapshot.borderRadius || '0px'),
    fontFamily: snapshot.fontFamily || 'sans-serif',
    fontSize: Math.max(0, safeFiniteNumber(snapshot.fontSize, 16)),
    fontWeight,
    lineHeight: numericLineHeight,
    color: snapshot.color || '#F4F4F8',
    backgroundColor: snapshot.backgroundColor || '#0C0C11',
  };
}

/**
 * Generates editable StudioLayer[] measurement and callout overlays representing the
 * selected Developer Lens specs so users can selectively include them in exports.
 */
export function formatSpecLayers(
  metrics: ElementStyleMetrics,
  selectionInput: Partial<DevLensSpecSelection> = {},
  options: { offsetX?: number; offsetY?: number; scale?: number } = {},
): StudioLayer[] {
  const selection: DevLensSpecSelection = { ...DEFAULT_DEV_LENS_SELECTION, ...selectionInput };
  const scale = options.scale ?? 1;
  const offsetX = options.offsetX ?? 0;
  const offsetY = options.offsetY ?? 0;
  const x = Math.round(metrics.rect.x * scale + offsetX);
  const y = Math.round(metrics.rect.y * scale + offsetY);
  const width = Math.max(1, Math.round(metrics.rect.width * scale));
  const height = Math.max(1, Math.round(metrics.rect.height * scale));
  const layers: StudioLayer[] = [];

  // Outline target box when any spec overlay is enabled.
  if (Object.values(selection).some(Boolean)) {
    layers.push({
      id: createId('devlens_box'),
      type: 'annotation',
      kind: 'rect',
      name: `Spec Outline (${metrics.tagName})`,
      visible: true,
      locked: false,
      opacity: 0.9,
      transform: { x, y, width, height, rotation: 0, scaleX: 1, scaleY: 1 },
      stroke: { color: '#B9A6FF', width: 1.5, dash: [4, 3] },
      fill: 'rgba(185, 166, 255, 0.08)',
      metadata: { devLens: true, tagName: metrics.tagName },
    });
  }

  if (selection.dimensions) {
    const dimLabel = `${roundPx(metrics.rect.width)} × ${roundPx(metrics.rect.height)} px`;
    layers.push({
      id: createId('devlens_dim'),
      type: 'annotation',
      kind: 'measurement',
      name: `Dimension ${dimLabel}`,
      visible: true,
      locked: false,
      opacity: 1,
      transform: {
        x,
        y: Math.max(0, y - 24),
        width,
        height: 20,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
      },
      // Layer-local coordinates: renderAnnotationLayer already applies layer.transform.
      points: [
        { x: 0, y: 10 },
        { x: width, y: 10 },
      ],
      stroke: { color: '#B9A6FF', width: 1.5 },
      textColor: '#F4F4F8',
      fontSize: 11,
      fontFamily: 'ui-monospace, monospace',
      measurementLabel: dimLabel,
      metadata: { devLens: true, specType: 'dimensions' },
    });
  }

  const calloutLines: string[] = [];
  if (selection.spacing) {
    const pad = formatBoxShorthand(metrics.padding);
    const mar = formatBoxShorthand(metrics.margin);
    if (pad !== '0px') calloutLines.push(`pad: ${pad}`);
    if (mar !== '0px') calloutLines.push(`mar: ${mar}`);
  }
  if (selection.border) {
    const bw = formatBoxShorthand(metrics.borderWidth);
    const br = formatRadiusShorthand(metrics.borderRadius);
    if (bw !== '0px') calloutLines.push(`border: ${bw}`);
    if (br !== '0px') calloutLines.push(`radius: ${br}`);
  }
  if (selection.typography) {
    calloutLines.push(
      `type: ${metrics.fontFamily.split(',')[0]?.trim() || metrics.fontFamily} ${roundPx(metrics.fontSize)}px/${formatLineHeight(metrics.lineHeight)} (${metrics.fontWeight})`,
    );
  }
  if (selection.colors) {
    calloutLines.push(
      `color: ${normalizeColorToHex(metrics.color)} / bg: ${normalizeColorToHex(metrics.backgroundColor)}`,
    );
  }
  if (selection.contrast) {
    const contrast = computeContrastRatio(metrics.color, metrics.backgroundColor);
    calloutLines.push(`contrast: ${contrast.formatted} (${contrast.level})`);
  }

  if (calloutLines.length > 0) {
    const cardWidth = Math.max(
      220,
      Math.min(360, calloutLines.reduce((m, l) => Math.max(m, l.length * 6.8), 0) + 24),
    );
    const cardHeight = calloutLines.length * 16 + 20;
    layers.push({
      id: createId('devlens_spec'),
      type: 'text',
      name: `Spec Card (${metrics.tagName})`,
      visible: true,
      locked: false,
      opacity: 1,
      transform: {
        x: x + width + 16,
        y,
        width: Math.round(cardWidth),
        height: Math.round(cardHeight),
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
      },
      text: calloutLines.join('\n'),
      style: {
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
        fontSize: 11,
        fontWeight: 500,
        lineHeight: 1.45,
        color: '#F4F4F8',
        align: 'left',
        verticalAlign: 'top',
      },
      backgroundColor: '#0C0C11',
      padding: { top: 8, right: 12, bottom: 8, left: 12 },
      borderRadius: 8,
      shadow: { color: 'rgba(0,0,0,0.45)', offsetX: 0, offsetY: 6, blur: 18, spread: 0 },
      metadata: { devLens: true, specType: 'callout' },
    });
  }

  return layers;
}
