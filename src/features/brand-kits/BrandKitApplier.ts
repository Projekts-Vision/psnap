import {
  BRAND_KIT_SCHEMA_VERSION,
  brandKitSchema,
  type BrandBackgroundPreset,
  type BrandKit,
  type BrandWatermarkConfig,
} from '@/domain/brand-kits';
import type { Dimensions } from '@/domain/capture';
import type {
  BackgroundDefinition,
  FrameLayer,
  ImageLayer,
  StudioDocument,
  StudioLayer,
  TextLayer,
} from '@/domain/documents';
import { interpolateFilenamePattern, type FilenameTokenValues } from '@/domain/recipes';
import { createId } from '@/shared/utilities';

export interface ApplyBrandKitOptions {
  readonly applyBackground?: boolean;
  readonly backgroundPresetId?: string;
  readonly applyFrameStyle?: boolean;
  readonly applyAnnotationStyle?: boolean;
  readonly applyFonts?: boolean;
  readonly applyPalette?: boolean;
  /** Defaults to kit.watermark?.enabled === true. Never forces branding when OFF. */
  readonly applyWatermark?: boolean;
  /** Opt-in logo overlay; defaults to false so exports remain unbranded unless requested. */
  readonly includeLogoLayer?: boolean;
  readonly logoAssetId?: string;
  readonly canvasSize?: Dimensions;
  readonly now?: number;
}

export interface CreateBrandKitOverrides {
  readonly name?: string;
  readonly description?: string;
}

const WATERMARK_ROLE = 'watermark';
const LOGO_ROLE = 'logo';

function isManagedBrandLayer(layer: StudioLayer): boolean {
  return layer.metadata?.brandKitManaged === true;
}

function buildBackgroundFromPreset(
  kit: BrandKit,
  preset?: BrandBackgroundPreset,
): BackgroundDefinition | null {
  if (!preset) return null;
  if (preset.type === 'solid') {
    return { type: 'solid', color: preset.color ?? kit.colors.background };
  }
  const gradient = kit.gradients.find((g) => g.id === preset.gradientId) ?? kit.gradients[0];
  if (!gradient) {
    return { type: 'solid', color: kit.colors.background };
  }
  return {
    type: 'linear-gradient',
    angleDeg: gradient.angleDeg,
    stops: gradient.stops.map((stop) => ({ offset: stop.offset, color: stop.color })),
  };
}

function computeCornerCoords(
  position: BrandWatermarkConfig['position'],
  canvas: Dimensions,
  boxW: number,
  boxH: number,
  margin: number,
): { x: number; y: number } {
  switch (position) {
    case 'top-left':
      return { x: margin, y: margin };
    case 'top-right':
      return { x: Math.max(margin, canvas.width - boxW - margin), y: margin };
    case 'bottom-left':
      return { x: margin, y: Math.max(margin, canvas.height - boxH - margin) };
    case 'bottom-right':
      return {
        x: Math.max(margin, canvas.width - boxW - margin),
        y: Math.max(margin, canvas.height - boxH - margin),
      };
  }
}

function createWatermarkLayer(kit: BrandKit, canvas: Dimensions): TextLayer | null {
  const wm = kit.watermark;
  if (!wm?.enabled) return null;
  const label = wm.text?.trim();
  if (!label) return null;

  const boxW = Math.min(320, Math.max(120, label.length * 8 + 24));
  const boxH = 28;
  const pos = computeCornerCoords(wm.position, canvas, boxW, boxH, 24);
  const align = wm.position.endsWith('right') ? 'right' : 'left';

  return {
    id: createId('wm'),
    type: 'text',
    name: `${kit.name} Watermark`,
    visible: true,
    locked: false,
    opacity: Math.max(0.05, Math.min(1, wm.opacity)),
    transform: {
      x: pos.x,
      y: pos.y,
      width: boxW,
      height: boxH,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
    },
    text: label,
    style: {
      fontFamily: kit.fonts.body,
      fontSize: 13,
      fontWeight: 500,
      lineHeight: 1.2,
      color: kit.colors.muted,
      align,
    },
    metadata: {
      brandKitManaged: true,
      brandKitId: kit.id,
      role: WATERMARK_ROLE,
    },
  };
}

function createLogoLayer(kit: BrandKit, assetId: string, canvas: Dimensions): ImageLayer {
  const position = kit.watermark?.position ?? 'top-left';
  const size = 40;
  const pos = computeCornerCoords(position, canvas, size, size, 24);
  return {
    id: createId('logo'),
    type: 'image',
    name: `${kit.name} Logo`,
    visible: true,
    locked: false,
    opacity: 1,
    transform: { x: pos.x, y: pos.y, width: size, height: size, rotation: 0, scaleX: 1, scaleY: 1 },
    assetId,
    fit: 'contain',
    metadata: {
      brandKitManaged: true,
      brandKitId: kit.id,
      role: LOGO_ROLE,
    },
  };
}

/**
 * Applies a BrandKit non-destructively to a StudioDocument.
 * Idempotent: replaces only layers previously managed by BrandKitApplier, never touching captures.
 * Respects watermark.enabled (OFF by default — zero forced branding).
 */
export function applyBrandKitToDocument(
  doc: StudioDocument,
  kit: BrandKit,
  options: ApplyBrandKitOptions = {},
): StudioDocument {
  const applyBackground = options.applyBackground ?? true;
  const applyFrameStyle = options.applyFrameStyle ?? true;
  const applyAnnotationStyle = options.applyAnnotationStyle ?? true;
  const applyFonts = options.applyFonts ?? true;
  const applyPalette = options.applyPalette ?? true;
  const applyWatermark = options.applyWatermark ?? kit.watermark?.enabled === true;
  const includeLogoLayer = options.includeLogoLayer ?? false;
  const now = options.now ?? Date.now();

  const canvasWidth = options.canvasSize
    ? Math.max(64, Math.round(options.canvasSize.width))
    : doc.canvas.width;
  const canvasHeight = options.canvasSize
    ? Math.max(64, Math.round(options.canvasSize.height))
    : doc.canvas.height;
  const preset =
    kit.backgrounds.find((b) => b.id === options.backgroundPresetId) ?? kit.backgrounds[0];

  const nextBackground = applyBackground
    ? (buildBackgroundFromPreset(kit, preset) ?? { type: 'solid', color: kit.colors.background })
    : doc.canvas.background;

  const nextPadding =
    applyBackground && preset
      ? {
          top: preset.padding,
          right: preset.padding,
          bottom: preset.padding,
          left: preset.padding,
        }
      : doc.canvas.padding;

  const nextLayers: StudioLayer[] = doc.layers
    .filter((layer) => !isManagedBrandLayer(layer))
    .map((layer) => {
      if (layer.type === 'frame' && applyFrameStyle) {
        const nextKind = kit.frameStyle.kind;
        const updatedFrame: FrameLayer = {
          ...layer,
          frameKind: nextKind,
          backgroundColor: kit.frameStyle.backgroundColor,
          borderColor: kit.frameStyle.borderColor,
          borderRadius: kit.frameStyle.borderRadius,
          showControls: kit.frameStyle.showControls,
          ...(nextKind === 'none'
            ? { padding: 0, chromeHeight: 0 }
            : nextKind === 'browser'
              ? { chromeHeight: layer.chromeHeight || 40 }
              : nextKind === 'window-minimal'
                ? { chromeHeight: layer.chromeHeight || 28 }
                : {}),
        };
        return updatedFrame;
      }

      if (layer.type === 'annotation' && applyAnnotationStyle) {
        return {
          ...layer,
          stroke: {
            ...layer.stroke,
            color: kit.annotationStyle.strokeColor,
            width: kit.annotationStyle.strokeWidth,
          },
          fill: layer.fill !== undefined ? kit.annotationStyle.fillColor : undefined,
          fontFamily: kit.annotationStyle.fontFamily,
          textColor: applyPalette ? kit.colors.text : layer.textColor,
        };
      }

      if (layer.type === 'text' && (applyFonts || applyPalette)) {
        return {
          ...layer,
          style: {
            ...layer.style,
            fontFamily: applyFonts ? kit.fonts.body : layer.style.fontFamily,
            color: applyPalette ? kit.colors.text : layer.style.color,
          },
        };
      }

      if (layer.type === 'shape' && applyPalette) {
        return {
          ...layer,
          stroke: layer.stroke ? { ...layer.stroke, color: kit.colors.accent } : undefined,
        };
      }

      return layer;
    });

  const canvasSize: Dimensions = { width: canvasWidth, height: canvasHeight };
  const resolvedLogoAssetId =
    options.logoAssetId ??
    (kit.watermark?.logoId
      ? kit.logos.find((logo) => logo.id === kit.watermark?.logoId)?.assetId
      : undefined) ??
    (includeLogoLayer ? kit.logos.find((logo) => Boolean(logo.assetId))?.assetId : undefined);

  if (
    resolvedLogoAssetId &&
    (includeLogoLayer || (applyWatermark && kit.watermark?.enabled && kit.watermark.logoId))
  ) {
    nextLayers.push(createLogoLayer(kit, resolvedLogoAssetId, canvasSize));
  }
  if (applyWatermark && kit.watermark?.enabled) {
    const wmLayer = createWatermarkLayer(kit, canvasSize);
    if (wmLayer) {
      nextLayers.push(wmLayer);
    }
  }

  return {
    ...doc,
    canvas: {
      ...doc.canvas,
      width: canvasWidth,
      height: canvasHeight,
      background: nextBackground,
      padding: nextPadding,
      borderRadius: applyBackground && preset ? preset.borderRadius : doc.canvas.borderRadius,
    },
    layers: nextLayers,
    updatedAt: now,
    revision: doc.revision + 1,
  };
}

export function resolveBrandFilename(
  kit: BrandKit,
  values: FilenameTokenValues,
  extension?: string,
): string {
  return interpolateFilenamePattern(kit.filenamePattern, values, extension);
}

/**
 * Resolves public/brand-kits/* asset paths to extension-relative URLs.
 * Normalizes leading slashes and maps legacy -mark.svg starter paths to .png rasters.
 */
export function resolveBrandAssetUrl(assetPath?: string): string | null {
  if (!assetPath) return null;
  const trimmed = assetPath.trim();
  if (!trimmed) return null;
  const cleaned = trimmed.replace(/^\/?public\//, '/').replace(/^([^/])/, '/$1');
  if (cleaned.startsWith('/brand-kits/') && cleaned.endsWith('-mark.svg')) {
    return cleaned.replace(/\.svg$/, '.png');
  }
  return cleaned;
}

export function cloneBrandKit(kit: BrandKit, overrides: CreateBrandKitOverrides = {}): BrandKit {
  const now = Date.now();
  return {
    ...structuredClone(kit),
    id: createId('brand-kit'),
    name: overrides.name?.trim() || `${kit.name} Copy`,
    description: overrides.description ?? kit.description,
    builtIn: false,
    createdAt: now,
    updatedAt: now,
  };
}

export function createEmptyBrandKit(overrides: CreateBrandKitOverrides = {}): BrandKit {
  const now = Date.now();
  const gradientId = createId('grad');
  const bgGradId = createId('bg');
  const bgSolidId = createId('bg');

  return {
    schemaVersion: BRAND_KIT_SCHEMA_VERSION,
    id: createId('brand-kit'),
    name: overrides.name?.trim() || 'New Brand Kit',
    description: overrides.description ?? 'Custom client visual identity preset.',
    builtIn: false,
    colors: {
      primary: '#F4F4F8',
      secondary: '#C6C6D6',
      accent: '#B9A6FF',
      background: '#050507',
      surface: '#0C0C11',
      text: '#F4F4F8',
      muted: '#9A9AAE',
    },
    gradients: [
      {
        id: gradientId,
        name: 'Primary Gradient',
        angleDeg: 135,
        stops: [
          { offset: 0, color: '#0C0C11' },
          { offset: 1, color: '#1F1B30' },
        ],
      },
    ],
    logos: [],
    fonts: {
      heading: 'Outfit, system-ui, sans-serif',
      body: 'Outfit, system-ui, sans-serif',
      mono: 'ui-monospace, SFMono-Regular, Menlo, monospace',
    },
    backgrounds: [
      {
        id: bgGradId,
        name: 'Gradient Frame',
        type: 'gradient',
        gradientId,
        padding: 48,
        borderRadius: 14,
      },
      {
        id: bgSolidId,
        name: 'Solid Base',
        type: 'solid',
        color: '#050507',
        padding: 36,
        borderRadius: 10,
      },
    ],
    frameStyle: {
      kind: 'browser',
      backgroundColor: '#13131B',
      borderColor: '#FFFFFF1A',
      borderRadius: 12,
      showControls: true,
    },
    annotationStyle: {
      strokeColor: '#B9A6FF',
      fillColor: '#B9A6FF26',
      strokeWidth: 3,
      fontFamily: 'Outfit, system-ui, sans-serif',
    },
    // Zero forced branding: watermark is strictly OFF by default.
    watermark: {
      enabled: false,
      text: '',
      position: 'bottom-right',
      opacity: 0.5,
    },
    canvasPresetIds: ['preset-desktop-1440x900', 'preset-social-1200x630'],
    filenamePattern: '{domain}-{mode}-{date}',
    createdAt: now,
    updatedAt: now,
  };
}

export function serializeBrandKitJson(kit: BrandKit): string {
  return JSON.stringify(kit, null, 2);
}

export function parseBrandKitImportJson(
  rawJson: string,
): { ok: true; kit: BrandKit } | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { ok: false, error: 'Invalid JSON file. Could not parse Brand Kit.' };
  }

  const result = brandKitSchema.safeParse(parsed);
  if (!result.success) {
    const firstIssue = result.error.issues[0];
    const field = firstIssue
      ? `${firstIssue.path.join('.') || 'kit'}: ${firstIssue.message}`
      : 'Schema mismatch';
    return { ok: false, error: `Invalid Brand Kit format (${field}).` };
  }

  const now = Date.now();
  return {
    ok: true,
    kit: {
      ...result.data,
      id: createId('brand-kit'),
      builtIn: false,
      createdAt: now,
      updatedAt: now,
    },
  };
}
