import { z } from 'zod';
import { pointSchema, type Dimensions, type Point } from '@/domain/capture';
import { createId } from '@/shared/utilities';
import {
  cssColorSchema,
  finiteNumberSchema,
  idSchema,
  nonNegativeNumberSchema,
  positiveNumberSchema,
} from '@/shared/validation';
import type {
  AnnotationLayer,
  LayerTransform,
  RedactionLayer,
  ShapeLayer,
  StudioLayer,
} from './types';

export const quickPreviewDrawAnnotationSchema = z.object({
  id: idSchema,
  tool: z.literal('draw'),
  color: cssColorSchema,
  strokeWidth: positiveNumberSchema.max(100),
  points: z.array(pointSchema).min(1).max(5000),
});

export const quickPreviewRectAnnotationSchema = z.object({
  id: idSchema,
  tool: z.literal('rect'),
  color: cssColorSchema,
  strokeWidth: positiveNumberSchema.max(100),
  x: finiteNumberSchema,
  y: finiteNumberSchema,
  width: nonNegativeNumberSchema,
  height: nonNegativeNumberSchema,
});

export const quickPreviewArrowAnnotationSchema = z.object({
  id: idSchema,
  tool: z.literal('arrow'),
  color: cssColorSchema,
  strokeWidth: positiveNumberSchema.max(100),
  x1: finiteNumberSchema,
  y1: finiteNumberSchema,
  x2: finiteNumberSchema,
  y2: finiteNumberSchema,
});

export const quickPreviewHighlightAnnotationSchema = z.object({
  id: idSchema,
  tool: z.literal('highlight'),
  color: cssColorSchema,
  strokeWidth: positiveNumberSchema.max(200),
  points: z.array(pointSchema).min(1).max(5000),
});

export const quickPreviewBlurAnnotationSchema = z.object({
  id: idSchema,
  tool: z.literal('blur'),
  intensity: positiveNumberSchema.max(100),
  x: finiteNumberSchema,
  y: finiteNumberSchema,
  width: nonNegativeNumberSchema,
  height: nonNegativeNumberSchema,
});

export const quickPreviewAnnotationSchema = z.discriminatedUnion('tool', [
  quickPreviewDrawAnnotationSchema,
  quickPreviewRectAnnotationSchema,
  quickPreviewArrowAnnotationSchema,
  quickPreviewHighlightAnnotationSchema,
  quickPreviewBlurAnnotationSchema,
]);

export type QuickPreviewAnnotation = z.infer<typeof quickPreviewAnnotationSchema>;

function makeTransform(x: number, y: number, width: number, height: number): LayerTransform {
  return {
    x,
    y,
    width: Math.max(1, width),
    height: Math.max(1, height),
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
  };
}

function mapStrokeBounds(points: readonly Point[]): {
  minX: number;
  minY: number;
  width: number;
  height: number;
} {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const pt of points) {
    minX = Math.min(minX, pt.x);
    minY = Math.min(minY, pt.y);
    maxX = Math.max(maxX, pt.x);
    maxY = Math.max(maxY, pt.y);
  }
  return {
    minX,
    minY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
  };
}

function convertFreehand(
  ann: Extract<QuickPreviewAnnotation, { tool: 'draw' | 'highlight' }>,
  index: number,
  mapPt: (pt: Point) => Point,
  strokeScale: number,
): AnnotationLayer {
  const canvasPts = ann.points.map(mapPt);
  const bounds = mapStrokeBounds(canvasPts);
  const localPts = canvasPts.map((pt) => ({ x: pt.x - bounds.minX, y: pt.y - bounds.minY }));
  const isHighlight = ann.tool === 'highlight';
  return {
    id: createId('layer'),
    type: 'annotation',
    kind: 'freehand',
    name: isHighlight ? `Highlight ${index + 1}` : `Drawing ${index + 1}`,
    visible: true,
    locked: false,
    // Render highlight strokes as translucent freehand paths since renderer 'highlight' fills a rect.
    opacity: isHighlight ? 0.38 : 1,
    transform: makeTransform(bounds.minX, bounds.minY, bounds.width, bounds.height),
    points: localPts,
    stroke: {
      color: ann.color,
      width: Math.max(1, ann.strokeWidth * strokeScale),
      lineCap: 'round',
      lineJoin: 'round',
    },
    metadata: { source: 'quick-preview', previewTool: ann.tool, previewId: ann.id },
  };
}

export function quickPreviewAnnotationsToLayers(
  annotations: readonly QuickPreviewAnnotation[],
  imageTransform: LayerTransform,
  imageNaturalSize: Dimensions,
): StudioLayer[] {
  const scaleX =
    imageNaturalSize.width > 0
      ? (imageTransform.width * imageTransform.scaleX) / imageNaturalSize.width
      : 1;
  const scaleY =
    imageNaturalSize.height > 0
      ? (imageTransform.height * imageTransform.scaleY) / imageNaturalSize.height
      : 1;
  const strokeScale = (Math.abs(scaleX) + Math.abs(scaleY)) / 2 || 1;
  const mapPt = (pt: Point): Point => ({
    x: imageTransform.x + pt.x * scaleX,
    y: imageTransform.y + pt.y * scaleY,
  });

  const layers: StudioLayer[] = [];
  for (let i = 0; i < annotations.length; i += 1) {
    const ann = annotations[i];
    if (!ann) continue;

    if (ann.tool === 'draw' || ann.tool === 'highlight') {
      if (ann.points.length === 0) continue;
      layers.push(convertFreehand(ann, i, mapPt, strokeScale));
      continue;
    }

    if (ann.tool === 'arrow') {
      const a = mapPt({ x: ann.x1, y: ann.y1 });
      const b = mapPt({ x: ann.x2, y: ann.y2 });
      const bounds = mapStrokeBounds([a, b]);
      const layer: AnnotationLayer = {
        id: createId('layer'),
        type: 'annotation',
        kind: 'arrow',
        name: `Arrow ${i + 1}`,
        visible: true,
        locked: false,
        opacity: 1,
        transform: makeTransform(bounds.minX, bounds.minY, bounds.width, bounds.height),
        points: [
          { x: a.x - bounds.minX, y: a.y - bounds.minY },
          { x: b.x - bounds.minX, y: b.y - bounds.minY },
        ],
        arrowHead: 'triangle',
        stroke: {
          color: ann.color,
          width: Math.max(1, ann.strokeWidth * strokeScale),
          lineCap: 'round',
          lineJoin: 'round',
        },
        metadata: { source: 'quick-preview', previewTool: ann.tool, previewId: ann.id },
      };
      layers.push(layer);
      continue;
    }

    const tl = mapPt({ x: ann.x, y: ann.y });
    const w = Math.abs(ann.width * scaleX);
    const h = Math.abs(ann.height * scaleY);

    if (ann.tool === 'rect') {
      const layer: ShapeLayer = {
        id: createId('layer'),
        type: 'shape',
        shape: 'rect',
        name: `Rectangle ${i + 1}`,
        visible: true,
        locked: false,
        opacity: 1,
        transform: makeTransform(tl.x, tl.y, w, h),
        borderRadius: 6,
        stroke: {
          color: ann.color,
          width: Math.max(1, ann.strokeWidth * strokeScale),
          lineJoin: 'round',
        },
        metadata: { source: 'quick-preview', previewTool: ann.tool, previewId: ann.id },
      };
      layers.push(layer);
      continue;
    }

    const layer: RedactionLayer = {
      id: createId('layer'),
      type: 'redaction',
      mode: 'blur',
      name: `Blur ${i + 1}`,
      visible: true,
      locked: false,
      opacity: 1,
      transform: makeTransform(tl.x, tl.y, w, h),
      intensity: ann.intensity,
      reason: 'Quick Preview blur',
      metadata: { source: 'quick-preview', previewTool: ann.tool, previewId: ann.id },
    };
    layers.push(layer);
  }
  return layers;
}
