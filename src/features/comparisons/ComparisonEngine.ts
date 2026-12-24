import type { Dimensions, Rectangle } from '@/domain/capture';
import {
  createStudioDocument,
  type BackgroundDefinition,
  type ImageLayer,
  type ShapeLayer,
  type StudioDocument,
  type StudioLayer,
  type TextLayer,
} from '@/domain/documents';
import type { PixelDiffResult } from '@/processing/workers/pixelDiff';
import { createId } from '@/shared/utilities';

export type ComparisonMode =
  'side-by-side' | 'split-vertical' | 'split-horizontal' | 'opacity-overlay' | 'pixel-diff';

export type AlignmentMode = 'top-left' | 'center' | 'scale-to-fit';

export interface ComparisonImageRef {
  readonly label: string;
  readonly assetId: string;
  readonly width: number;
  readonly height: number;
}

export interface DimensionMismatchReport {
  readonly mismatch: boolean;
  readonly widthDelta: number;
  readonly heightDelta: number;
  readonly aspectMismatch: boolean;
  readonly before: Dimensions;
  readonly after: Dimensions;
  readonly message: string | null;
}

export interface AlignedPlacement {
  readonly beforeRect: Rectangle;
  readonly afterRect: Rectangle;
  readonly canvasSize: Dimensions;
}

export interface ComposeComparisonInput {
  readonly name?: string;
  readonly mode: ComparisonMode;
  readonly alignment: AlignmentMode;
  readonly before: ComparisonImageRef;
  readonly after: ComparisonImageRef;
  readonly splitPercent?: number;
  readonly overlayOpacity?: number;
  readonly heatmapAssetId?: string;
  readonly diffSummary?: Pick<PixelDiffResult, 'diffPixels' | 'diffPercent' | 'exactMatch'>;
  readonly showLabels?: boolean;
  readonly padding?: number;
  readonly gap?: number;
  readonly background?: BackgroundDefinition;
  readonly now?: number;
}

const DEFAULT_BACKGROUND: BackgroundDefinition = { type: 'solid', color: '#0c0c11' };

export function detectDimensionMismatch(
  before: Dimensions,
  after: Dimensions,
): DimensionMismatchReport {
  const wA = Math.max(0, Math.round(before.width));
  const hA = Math.max(0, Math.round(before.height));
  const wB = Math.max(0, Math.round(after.width));
  const hB = Math.max(0, Math.round(after.height));
  const widthDelta = wB - wA;
  const heightDelta = hB - hA;
  const mismatch = widthDelta !== 0 || heightDelta !== 0;

  const ratioA = hA > 0 ? wA / hA : 0;
  const ratioB = hB > 0 ? wB / hB : 0;
  const aspectMismatch = Math.abs(ratioA - ratioB) > 0.01;

  if (!mismatch) {
    return {
      mismatch: false,
      widthDelta: 0,
      heightDelta: 0,
      aspectMismatch: false,
      before: { width: wA, height: hA },
      after: { width: wB, height: hB },
      message: null,
    };
  }

  const parts: string[] = [];
  if (widthDelta !== 0) parts.push(`${widthDelta > 0 ? '+' : ''}${widthDelta}px wide`);
  if (heightDelta !== 0) parts.push(`${heightDelta > 0 ? '+' : ''}${heightDelta}px tall`);
  const aspectNote = aspectMismatch ? ' Aspect ratio differs.' : '';

  return {
    mismatch: true,
    widthDelta,
    heightDelta,
    aspectMismatch,
    before: { width: wA, height: hA },
    after: { width: wB, height: hB },
    message: `Dimension mismatch: Before is ${wA}×${hA}px, After is ${wB}×${hB}px (${parts.join(', ')}).${aspectNote}`,
  };
}

function fitWithin(source: Dimensions, target: Dimensions): Dimensions {
  if (source.width <= 0 || source.height <= 0 || target.width <= 0 || target.height <= 0) {
    return { width: Math.max(1, target.width), height: Math.max(1, target.height) };
  }
  const scale = Math.min(target.width / source.width, target.height / source.height);
  return {
    width: Math.max(1, Math.round(source.width * scale)),
    height: Math.max(1, Math.round(source.height * scale)),
  };
}

/**
 * Computes deterministic layer coordinates for Before & After alignment modes.
 */
export function computeAlignedPlacement(
  before: Dimensions,
  after: Dimensions,
  alignment: AlignmentMode,
  targetBounds?: Dimensions,
): AlignedPlacement {
  const bW = Math.max(1, Math.round(before.width));
  const bH = Math.max(1, Math.round(before.height));
  const aW = Math.max(1, Math.round(after.width));
  const aH = Math.max(1, Math.round(after.height));

  const canvasSize: Dimensions = targetBounds ?? {
    width: Math.max(bW, aW),
    height: Math.max(bH, aH),
  };

  if (alignment === 'top-left') {
    return {
      beforeRect: { x: 0, y: 0, width: bW, height: bH },
      afterRect: { x: 0, y: 0, width: aW, height: aH },
      canvasSize,
    };
  }

  if (alignment === 'center') {
    return {
      beforeRect: {
        x: Math.round((canvasSize.width - bW) / 2),
        y: Math.round((canvasSize.height - bH) / 2),
        width: bW,
        height: bH,
      },
      afterRect: {
        x: Math.round((canvasSize.width - aW) / 2),
        y: Math.round((canvasSize.height - aH) / 2),
        width: aW,
        height: aH,
      },
      canvasSize,
    };
  }

  const fitBefore = fitWithin({ width: bW, height: bH }, canvasSize);
  const fitAfter = fitWithin({ width: aW, height: aH }, canvasSize);
  return {
    beforeRect: {
      x: Math.round((canvasSize.width - fitBefore.width) / 2),
      y: Math.round((canvasSize.height - fitBefore.height) / 2),
      width: fitBefore.width,
      height: fitBefore.height,
    },
    afterRect: {
      x: Math.round((canvasSize.width - fitAfter.width) / 2),
      y: Math.round((canvasSize.height - fitAfter.height) / 2),
      width: fitAfter.width,
      height: fitAfter.height,
    },
    canvasSize,
  };
}

function makeLabelLayer(text: string, x: number, y: number, width: number): TextLayer {
  return {
    id: createId('label'),
    type: 'text',
    name: `${text} Label`,
    visible: true,
    locked: false,
    opacity: 1,
    transform: { x, y, width: Math.max(80, width), height: 28, rotation: 0, scaleX: 1, scaleY: 1 },
    text,
    backgroundColor: 'rgba(12, 12, 17, 0.86)',
    borderRadius: 6,
    padding: { top: 4, right: 10, bottom: 4, left: 10 },
    style: {
      fontFamily: 'Outfit, system-ui, sans-serif',
      fontSize: 13,
      fontWeight: 600,
      lineHeight: 1.25,
      color: '#F4F4F8',
      align: 'center',
    },
  };
}

function makeImageLayer(
  ref: ComparisonImageRef,
  rect: Rectangle,
  opacity = 1,
  crop?: Rectangle,
): ImageLayer {
  return {
    id: createId('img'),
    type: 'image',
    name: ref.label,
    visible: true,
    locked: false,
    opacity: Math.max(0, Math.min(1, opacity)),
    transform: {
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
    },
    assetId: ref.assetId,
    fit: 'contain',
    crop,
  };
}

function makeDividerLine(x: number, y: number, width: number, height: number): ShapeLayer {
  return {
    id: createId('divider'),
    type: 'shape',
    name: 'Split Divider',
    visible: true,
    locked: false,
    opacity: 1,
    transform: { x, y, width, height, rotation: 0, scaleX: 1, scaleY: 1 },
    shape: 'rect',
    fill: '#B9A6FF',
  };
}

/**
 * Composes an editable static StudioDocument for side-by-side, split, overlay, or diff exports.
 */
export function composeComparisonDocument(input: ComposeComparisonInput): StudioDocument {
  const padding = Math.max(0, input.padding ?? 32);
  const gap = Math.max(0, input.gap ?? 24);
  const showLabels = input.showLabels ?? true;
  const labelOffset = showLabels ? 40 : 0;
  const layers: StudioLayer[] = [];

  if (input.mode === 'side-by-side') {
    const pairTarget =
      input.alignment === 'scale-to-fit'
        ? {
            width: Math.max(input.before.width, input.after.width),
            height: Math.max(input.before.height, input.after.height),
          }
        : undefined;
    const aligned = computeAlignedPlacement(input.before, input.after, input.alignment, pairTarget);
    const slotW = aligned.canvasSize.width;
    const slotH = aligned.canvasSize.height;

    const leftRect: Rectangle = {
      ...aligned.beforeRect,
      x: padding + aligned.beforeRect.x,
      y: padding + labelOffset + aligned.beforeRect.y,
    };
    const rightRect: Rectangle = {
      ...aligned.afterRect,
      x: padding + slotW + gap + aligned.afterRect.x,
      y: padding + labelOffset + aligned.afterRect.y,
    };

    layers.push(makeImageLayer(input.before, leftRect));
    layers.push(makeImageLayer(input.after, rightRect));
    if (showLabels) {
      layers.push(makeLabelLayer(input.before.label, padding, padding, Math.min(200, slotW)));
      layers.push(
        makeLabelLayer(input.after.label, padding + slotW + gap, padding, Math.min(200, slotW)),
      );
    }

    return createStudioDocument({
      name: input.name ?? `${input.before.label} vs ${input.after.label}`,
      width: padding * 2 + slotW * 2 + gap,
      height: padding * 2 + labelOffset + slotH,
      background: input.background ?? DEFAULT_BACKGROUND,
      layers,
      now: input.now,
    });
  }

  const aligned = computeAlignedPlacement(input.before, input.after, input.alignment);
  const stageW = aligned.canvasSize.width;
  const stageH = aligned.canvasSize.height;
  const ox = padding;
  const oy = padding + labelOffset;

  const beforeRect: Rectangle = {
    ...aligned.beforeRect,
    x: ox + aligned.beforeRect.x,
    y: oy + aligned.beforeRect.y,
  };
  const afterRect: Rectangle = {
    ...aligned.afterRect,
    x: ox + aligned.afterRect.x,
    y: oy + aligned.afterRect.y,
  };

  if (input.mode === 'pixel-diff') {
    if (input.heatmapAssetId) {
      layers.push(
        makeImageLayer(
          {
            label: 'Pixel Diff Heatmap',
            assetId: input.heatmapAssetId,
            width: stageW,
            height: stageH,
          },
          { x: ox, y: oy, width: stageW, height: stageH },
        ),
      );
    } else {
      // Never silently fall through to split-vertical when heatmap asset is not yet registered.
      const base = makeImageLayer(input.before, beforeRect, 0.35);
      base.metadata = { comparisonMode: 'pixel-diff', pendingHeatmap: true };
      layers.push(base);
    }
    if (showLabels) {
      const summary = input.diffSummary
        ? input.diffSummary.exactMatch
          ? 'Exact Match (0 diff px)'
          : `Diff: ${input.diffSummary.diffPixels.toLocaleString()} px (${input.diffSummary.diffPercent.toFixed(2)}%)`
        : 'Pixel Diff Heatmap';
      layers.push(makeLabelLayer(summary, ox, padding, Math.min(360, stageW)));
    }
  } else if (input.mode === 'opacity-overlay') {
    const opacity = Math.max(0, Math.min(1, input.overlayOpacity ?? 0.5));
    layers.push(makeImageLayer(input.before, beforeRect, 1));
    layers.push(makeImageLayer(input.after, afterRect, opacity));
    if (showLabels) {
      layers.push(
        makeLabelLayer(
          `${input.before.label} + ${input.after.label} (${Math.round(opacity * 100)}%)`,
          ox,
          padding,
          Math.min(380, stageW),
        ),
      );
    }
  } else if (input.mode === 'split-horizontal') {
    const ratio = Math.max(0.05, Math.min(0.95, (input.splitPercent ?? 50) / 100));
    const splitY = Math.round(stageH * ratio);
    const cutY = oy + splitY;
    layers.push(makeImageLayer(input.before, beforeRect, 1));

    const clipTop = Math.max(afterRect.y, cutY);
    const clipBottom = afterRect.y + afterRect.height;
    if (clipBottom > clipTop) {
      const visibleH = clipBottom - clipTop;
      const srcY = Math.round(
        ((clipTop - afterRect.y) / Math.max(1, afterRect.height)) * input.after.height,
      );
      const srcH = Math.max(
        1,
        Math.min(
          input.after.height - srcY,
          Math.round((visibleH / Math.max(1, afterRect.height)) * input.after.height),
        ),
      );
      layers.push(
        makeImageLayer(
          input.after,
          { x: afterRect.x, y: clipTop, width: afterRect.width, height: visibleH },
          1,
          { x: 0, y: srcY, width: input.after.width, height: srcH },
        ),
      );
    }

    layers.push(makeDividerLine(ox, cutY - 1, stageW, 3));
    if (showLabels) {
      layers.push(
        makeLabelLayer(
          `${input.before.label} / ${input.after.label}`,
          ox,
          padding,
          Math.min(320, stageW),
        ),
      );
    }
  } else {
    // split-vertical
    const ratio = Math.max(0.05, Math.min(0.95, (input.splitPercent ?? 50) / 100));
    const splitX = Math.round(stageW * ratio);
    const cutX = ox + splitX;
    layers.push(makeImageLayer(input.before, beforeRect, 1));

    const clipLeft = Math.max(afterRect.x, cutX);
    const clipRight = afterRect.x + afterRect.width;
    if (clipRight > clipLeft) {
      const visibleW = clipRight - clipLeft;
      const srcX = Math.round(
        ((clipLeft - afterRect.x) / Math.max(1, afterRect.width)) * input.after.width,
      );
      const srcW = Math.max(
        1,
        Math.min(
          input.after.width - srcX,
          Math.round((visibleW / Math.max(1, afterRect.width)) * input.after.width),
        ),
      );
      layers.push(
        makeImageLayer(
          input.after,
          { x: clipLeft, y: afterRect.y, width: visibleW, height: afterRect.height },
          1,
          { x: srcX, y: 0, width: srcW, height: input.after.height },
        ),
      );
    }

    layers.push(makeDividerLine(cutX - 1, oy, 3, stageH));
    if (showLabels) {
      layers.push(
        makeLabelLayer(
          `${input.before.label} | ${input.after.label}`,
          ox,
          padding,
          Math.min(320, stageW),
        ),
      );
    }
  }

  return createStudioDocument({
    name: input.name ?? `Comparison — ${input.mode}`,
    width: padding * 2 + stageW,
    height: padding * 2 + labelOffset + stageH,
    background: input.background ?? DEFAULT_BACKGROUND,
    layers,
    now: input.now,
  });
}
