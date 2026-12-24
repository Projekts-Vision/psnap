import type { RedactionLayer, RedactionMode } from '@/domain/documents';
import type { PrivacyFinding, PrivacyFindingKind } from '@/messaging/contracts';
import {
  sanitizeAndEncode,
  sanitizeRasterBuffer,
  verifySanitizedPixels,
  type SanitizationMask,
  type SanitizedExportBundle,
  type SanitizedRasterResult,
  type SanitizeAndEncodeOptions,
  type SanitizeOptions,
} from '@/processing/redaction/RasterSanitizer';
import type { RawRgbaBuffer } from '@/processing/raster/ImageOps';
import { createId, createLogger } from '@/shared';
import type {
  CaptureCoordinateMeta,
  ImageLayerGeometry,
  PrivacyCandidate,
  PrivacyCategory,
  PrivacyConfidence,
  PrivacyRect,
  PrivacyRedactionMode,
  SanitizationImpactReport,
  SanitizationVerificationReport,
  SharedAssetChecker,
  SharedAssetReference,
} from './types';

const logger = createLogger('privacy-shield');

export const PRIVACY_DISCLAIMERS = {
  heuristic: 'Heuristic detection assists review and never guarantees completeness.',
  visualOnly:
    'Blur and pixelate are visual effects only and are NOT secure redaction. Use an opaque solid mask to protect sensitive content.',
  permanent:
    'Permanent sanitization destroys original pixels in masked regions and generates a fresh raster and thumbnail. This cannot be undone.',
} as const;

export interface EditableRedactionOptions {
  /** Solid fill color for opaque masks. Defaults to obsidian #050507. */
  color?: string;
  /** Intensity for visual blur/pixelate modes. */
  intensity?: number;
  /** Target image layer ID when annotating a specific capture layer. */
  targetLayerId?: string;
  /** Coordinate offset to translate candidate rects into canvas space. */
  offsetX?: number;
  offsetY?: number;
  /** Scale factor converting candidate CSS rects into canvas/raster units. */
  scale?: number;
}

export interface PermanentSanitizationInput {
  assetId: string;
  source: RawRgbaBuffer;
  candidates: ReadonlyArray<PrivacyCandidate>;
  /** Optional manually drawn Studio RedactionLayers in canvas coordinates. */
  manualRedactionLayers?: ReadonlyArray<RedactionLayer>;
  /** Image layer geometry used to map canvas-space manual redaction layers into raster pixels. */
  imageGeometry?: ImageLayerGeometry;
  /** Capture DPR/scroll metadata used to map DOM candidate rects into raster pixels. */
  captureMeta?: CaptureCoordinateMeta;
  mode: PrivacyRedactionMode;
  color?: string;
  /** Explicitly upgrade blur/pixelate selections to solid opaque masks. Defaults to false (blocked with warning). */
  upgradeVisualToOpaque?: boolean;
  zeroRgb?: boolean;
  sharedAssetChecker?: SharedAssetChecker;
  sanitizerOptions?: Omit<SanitizeOptions, 'upgradeVisualEffectsToMask' | 'zeroRgb'>;
  /** When true, also re-encodes the sanitized image and fresh sanitized thumbnail. */
  encodeOptions?: Omit<SanitizeAndEncodeOptions, 'upgradeVisualEffectsToMask' | 'zeroRgb'>;
}

export interface PermanentSanitizationResult {
  sanitized: SanitizedRasterResult;
  bundle: SanitizedExportBundle | null;
  report: SanitizationVerificationReport;
}

function mapFindingKindToCategory(kind: PrivacyFindingKind, preview: string): PrivacyCategory {
  switch (kind) {
    case 'email':
      return 'email';
    case 'phone':
      return 'phone';
    case 'payment-card':
      return 'card';
    case 'ip-address':
      return preview.includes(':') ? 'ipv6' : 'ipv4';
    case 'form-secret':
      return 'form-field';
    case 'custom':
    default:
      return 'custom';
  }
}

function scoreToConfidence(score: number): PrivacyConfidence {
  if (score >= 0.8) return 'high';
  if (score >= 0.5) return 'medium';
  return 'low';
}

/**
 * Converts `PrivacyFinding[]` returned by `content.ts` into `PrivacyCandidate[]`.
 * When `meta` is passed, bounding rects are mapped into natural RGBA raster coordinates
 * (or pass `captureMeta` later to `mapDomRectToCanvas`/`mapDomRectToRgba`).
 */
export function mapFindingsToCandidates(
  findings: ReadonlyArray<PrivacyFinding>,
  meta?: CaptureCoordinateMeta,
): PrivacyCandidate[] {
  return findings.map((finding) => ({
    id: finding.id,
    category: mapFindingKindToCategory(finding.kind, finding.previewMasked),
    maskedPreview: finding.previewMasked,
    confidence: scoreToConfidence(finding.confidence),
    rect: meta ? mapDomRectToRgba(finding.rect, meta) : { ...finding.rect },
    selected: true,
    reason: finding.label,
  }));
}

/**
 * Maps a DOM CSS viewport rect into natural screenshot RGBA pixel coordinates.
 * Multiplies by DPR and offsets by scrollX/scrollY when targeting a full-page document raster.
 */
export function mapDomRectToRgba(rect: PrivacyRect, meta?: CaptureCoordinateMeta): PrivacyRect {
  const dpr =
    meta && Number.isFinite(meta.devicePixelRatio) && meta.devicePixelRatio > 0
      ? meta.devicePixelRatio
      : 1;
  const shiftX = meta?.isDocumentSpace ? (meta.scrollX ?? 0) : 0;
  const shiftY = meta?.isDocumentSpace ? (meta.scrollY ?? 0) : 0;
  return {
    x: (rect.x + shiftX) * dpr,
    y: (rect.y + shiftY) * dpr,
    width: Math.max(0, rect.width * dpr),
    height: Math.max(0, rect.height * dpr),
  };
}

function resolveCrop(geometry: ImageLayerGeometry): PrivacyRect {
  const crop = geometry.crop;
  if (crop && crop.width > 0 && crop.height > 0) {
    return crop;
  }
  return {
    x: 0,
    y: 0,
    width: Math.max(1, geometry.naturalWidth),
    height: Math.max(1, geometry.naturalHeight),
  };
}

/**
 * Maps a DOM CSS rect into Studio canvas coordinates aligned to an ImageLayer's
 * transform, scale, and optional crop rectangle.
 */
export function mapDomRectToCanvas(
  rect: PrivacyRect,
  imageGeometry: ImageLayerGeometry,
  captureMeta?: CaptureCoordinateMeta,
): PrivacyRect {
  const rgbaRect = mapDomRectToRgba(rect, captureMeta);
  const crop = resolveCrop(imageGeometry);
  const renderedW = Math.max(
    1,
    imageGeometry.transform.width * (imageGeometry.transform.scaleX ?? 1),
  );
  const renderedH = Math.max(
    1,
    imageGeometry.transform.height * (imageGeometry.transform.scaleY ?? 1),
  );
  const sx = renderedW / crop.width;
  const sy = renderedH / crop.height;

  return {
    x: imageGeometry.transform.x + (rgbaRect.x - crop.x) * sx,
    y: imageGeometry.transform.y + (rgbaRect.y - crop.y) * sy,
    width: Math.max(1, rgbaRect.width * sx),
    height: Math.max(1, rgbaRect.height * sy),
  };
}

/**
 * Converts Studio canvas-space RedactionLayers into natural-image-pixel SanitizationMasks,
 * accurately inverting the ImageLayer's transform, scale, and optional crop rectangle.
 */
export function masksFromRedactionLayers(
  layers: ReadonlyArray<RedactionLayer>,
  imageGeometry: ImageLayerGeometry,
  options: { fallbackColor?: string } = {},
): SanitizationMask[] {
  const crop = resolveCrop(imageGeometry);
  const renderedW = Math.max(
    1,
    imageGeometry.transform.width * (imageGeometry.transform.scaleX ?? 1),
  );
  const renderedH = Math.max(
    1,
    imageGeometry.transform.height * (imageGeometry.transform.scaleY ?? 1),
  );
  const invX = crop.width / renderedW;
  const invY = crop.height / renderedH;
  const natW = Math.max(0, imageGeometry.naturalWidth);
  const natH = Math.max(0, imageGeometry.naturalHeight);
  const fallbackColor = options.fallbackColor ?? '#000000';

  const masks: SanitizationMask[] = [];
  for (const layer of layers) {
    if (!layer.visible || layer.sanitized) continue;
    const lw = layer.transform.width * (layer.transform.scaleX ?? 1);
    const lh = layer.transform.height * (layer.transform.scaleY ?? 1);
    const rawX = crop.x + (layer.transform.x - imageGeometry.transform.x) * invX;
    const rawY = crop.y + (layer.transform.y - imageGeometry.transform.y) * invY;
    const rawW = lw * invX;
    const rawH = lh * invY;

    const x0 = Math.max(0, Math.min(natW, rawX));
    const y0 = Math.max(0, Math.min(natH, rawY));
    const x1 = Math.max(x0, Math.min(natW, rawX + rawW));
    const y1 = Math.max(y0, Math.min(natH, rawY + rawH));
    if (x1 - x0 <= 0 || y1 - y0 <= 0) continue;

    masks.push({
      id: layer.id,
      x: x0,
      y: y0,
      width: x1 - x0,
      height: y1 - y0,
      mode: layer.mode,
      color: layer.mode === 'mask' ? (layer.color ?? fallbackColor) : undefined,
      visible: true,
    });
  }
  return masks;
}

export function isSecureRedactionMode(mode: PrivacyRedactionMode): boolean {
  return mode === 'mask';
}

export function getModeWarning(mode: PrivacyRedactionMode): string | null {
  return mode === 'mask' ? null : PRIVACY_DISCLAIMERS.visualOnly;
}

function getSelectedCandidates(candidates: ReadonlyArray<PrivacyCandidate>): PrivacyCandidate[] {
  return candidates.filter((candidate) => candidate.selected);
}

/**
 * Converts approved Privacy Shield candidates into non-destructive editable Studio RedactionLayers.
 * The original image asset remains untouched until the user runs permanent sanitization.
 */
export function candidatesToRedactionLayers(
  candidates: ReadonlyArray<PrivacyCandidate>,
  mode: PrivacyRedactionMode,
  options: EditableRedactionOptions = {},
): RedactionLayer[] {
  const scale = options.scale ?? 1;
  const offsetX = options.offsetX ?? 0;
  const offsetY = options.offsetY ?? 0;
  const color = options.color ?? '#050507';
  const defaultIntensity = mode === 'blur' ? 14 : mode === 'pixelate' ? 12 : undefined;
  const intensity = options.intensity ?? defaultIntensity;

  const layers = getSelectedCandidates(candidates).map((candidate): RedactionLayer => ({
    id: createId('redact'),
    type: 'redaction',
    name: `Redact ${candidate.category} (${candidate.maskedPreview})`,
    visible: true,
    locked: false,
    opacity: 1,
    transform: {
      x: Math.round(candidate.rect.x * scale + offsetX),
      y: Math.round(candidate.rect.y * scale + offsetY),
      width: Math.max(1, Math.round(candidate.rect.width * scale)),
      height: Math.max(1, Math.round(candidate.rect.height * scale)),
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
    },
    mode: mode as RedactionMode,
    intensity,
    color: mode === 'mask' ? color : undefined,
    reason: candidate.reason,
    sanitized: false,
    targetLayerId: options.targetLayerId,
  }));

  // Log aggregate counts only — never log masked previews or sensitive content.
  logger.info('Created editable redaction layers', { count: layers.length, mode });
  return layers;
}

/** Converts approved candidates into RasterSanitizer mask specs. */
export function candidatesToSanitizationMasks(
  candidates: ReadonlyArray<PrivacyCandidate>,
  mode: PrivacyRedactionMode,
  options: { color?: string; scale?: number; offsetX?: number; offsetY?: number } = {},
): SanitizationMask[] {
  const scale = options.scale ?? 1;
  const offsetX = options.offsetX ?? 0;
  const offsetY = options.offsetY ?? 0;
  const color = options.color ?? '#000000';

  return getSelectedCandidates(candidates).map((candidate) => ({
    id: candidate.id,
    x: candidate.rect.x * scale + offsetX,
    y: candidate.rect.y * scale + offsetY,
    width: candidate.rect.width * scale,
    height: candidate.rect.height * scale,
    mode,
    color: mode === 'mask' ? color : undefined,
    visible: true,
  }));
}

/**
 * Inspects shared asset references and security warnings before permanent sanitization.
 */
export async function inspectSanitizationImpact(
  assetId: string,
  candidates: ReadonlyArray<PrivacyCandidate>,
  mode: PrivacyRedactionMode,
  sharedAssetChecker?: SharedAssetChecker,
  manualRedactionLayers: ReadonlyArray<RedactionLayer> = [],
): Promise<SanitizationImpactReport> {
  const selected = getSelectedCandidates(candidates);
  const activeManual = manualRedactionLayers.filter((layer) => layer.visible && !layer.sanitized);
  const totalCount = selected.length + activeManual.length;
  const warnings: string[] = [PRIVACY_DISCLAIMERS.permanent];
  const hasVisualManual = activeManual.some((layer) => layer.mode !== 'mask');
  const isModeSecure = (selected.length === 0 || isSecureRedactionMode(mode)) && !hasVisualManual;

  if (!isModeSecure) {
    warnings.push(PRIVACY_DISCLAIMERS.visualOnly);
  }
  if (totalCount === 0) {
    warnings.push('No privacy candidates or manual redaction layers are selected.');
  }

  let sharedReferences: SharedAssetReference[] = [];
  if (sharedAssetChecker) {
    try {
      sharedReferences = await sharedAssetChecker.getReferences(assetId);
      if (sharedReferences.length > 1) {
        warnings.push(
          `This asset is referenced by ${sharedReferences.length} items. Creating a sanitized copy preserves unrelated references unless you replace the shared asset.`,
        );
      }
    } catch (err) {
      logger.warn('Failed to inspect shared asset references', {
        assetId,
        error: err instanceof Error ? err.message : 'unknown error',
      });
      warnings.push(
        'Could not verify shared asset references. Saving as a new copy is recommended.',
      );
    }
  }

  return {
    assetId,
    selectedCount: totalCount,
    mode,
    isModeSecure,
    sharedReferences,
    warnings,
  };
}

/**
 * Orchestrates permanent pixel-level sanitization via RasterSanitizer, checks shared references
 * first, regenerates clean thumbnail/preview when encodeOptions are provided, and returns a
 * pixel-verified report proving zero original sensitive pixels survive inside masked regions.
 */
export async function runPermanentSanitization(
  input: PermanentSanitizationInput,
): Promise<PermanentSanitizationResult> {
  const manualLayers = input.manualRedactionLayers ?? [];
  const impact = await inspectSanitizationImpact(
    input.assetId,
    input.candidates,
    input.mode,
    input.sharedAssetChecker,
    manualLayers,
  );

  const mappedCandidates = input.captureMeta
    ? getSelectedCandidates(input.candidates).map((c) => ({
        ...c,
        rect: mapDomRectToRgba(c.rect, input.captureMeta),
      }))
    : input.candidates;

  const candidateMasks = candidatesToSanitizationMasks(mappedCandidates, input.mode, {
    color: input.color ?? '#000000',
  });

  const geometry: ImageLayerGeometry = input.imageGeometry ?? {
    transform: { x: 0, y: 0, width: input.source.width, height: input.source.height },
    naturalWidth: input.source.width,
    naturalHeight: input.source.height,
  };
  const manualMasks = masksFromRedactionLayers(manualLayers, geometry, {
    fallbackColor: input.color ?? '#000000',
  });
  const masks = [...candidateMasks, ...manualMasks];

  const nonSecureVisualCount = masks.filter((m) => m.mode !== 'mask').length;

  const sanitizeOptions: SanitizeOptions = {
    ...input.sanitizerOptions,
    upgradeVisualEffectsToMask: Boolean(input.upgradeVisualToOpaque),
    zeroRgb: Boolean(input.zeroRgb),
  };

  let sanitized: SanitizedRasterResult;
  let bundle: SanitizedExportBundle | null = null;

  if (input.encodeOptions) {
    const sourceImageData: ImageData =
      typeof ImageData === 'function'
        ? new ImageData(
            new Uint8ClampedArray(input.source.data),
            input.source.width,
            input.source.height,
          )
        : ({
            data: new Uint8ClampedArray(input.source.data),
            width: input.source.width,
            height: input.source.height,
            colorSpace: 'srgb',
          } as ImageData);

    bundle = await sanitizeAndEncode(sourceImageData, masks, {
      ...input.encodeOptions,
      ...sanitizeOptions,
      generateThumbnail: input.encodeOptions.generateThumbnail ?? true,
    });
    sanitized = bundle.sanitized;
  } else {
    sanitized = sanitizeRasterBuffer(input.source, masks, sanitizeOptions);
  }

  // Re-verify directly via RasterSanitizer proof helper for opaque applied masks.
  const doubleCheck =
    sanitized.appliedMaskSpecs.length > 0
      ? verifySanitizedPixels(
          input.source.data,
          sanitized.buffer.data,
          sanitized.appliedMaskSpecs,
          input.source.width,
          input.source.height,
          { tolerance: input.sanitizerOptions?.verificationTolerance ?? 0 },
        )
      : sanitized.verification;

  const combinedWarnings = Array.from(
    new Set([
      ...impact.warnings,
      ...sanitized.warnings.map((w) => w.message),
      ...doubleCheck.warnings.map((w) => w.message),
    ]),
  );

  const report: SanitizationVerificationReport = {
    passed:
      sanitized.verification.passed && doubleCheck.passed && sanitized.appliedMasks.length > 0,
    maskedCount: sanitized.appliedMasks.length,
    nonSecureVisualCount,
    leakedPixels: doubleCheck.totalLeakedPixels,
    checkedPixels: doubleCheck.totalCheckedPixels,
    warnings: combinedWarnings,
    sharedReferences: impact.sharedReferences,
    verifiedAt: Date.now(),
  };

  logger.info('Permanent sanitization completed', {
    passed: report.passed,
    maskedCount: report.maskedCount,
    leakedPixels: report.leakedPixels,
    checkedPixels: report.checkedPixels,
    sharedRefCount: report.sharedReferences.length,
  });

  return { sanitized, bundle, report };
}
