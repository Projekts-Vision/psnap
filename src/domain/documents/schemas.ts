import { z } from 'zod';
import { pointSchema, rectangleSchema } from '@/domain/capture';
import {
  cssColorSchema,
  finiteNumberSchema,
  idSchema,
  nonNegativeIntSchema,
  nonNegativeNumberSchema,
  positiveIntSchema,
  positiveNumberSchema,
  timestampSchema,
  unitIntervalSchema,
} from '@/shared/validation';
import { STUDIO_DOCUMENT_SCHEMA_VERSION } from './types';

export const gradientStopSchema = z.object({
  offset: unitIntervalSchema,
  color: cssColorSchema,
});

export const backgroundDefinitionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('solid'), color: cssColorSchema }),
  z.object({
    type: z.literal('linear-gradient'),
    angleDeg: finiteNumberSchema.min(-360).max(360),
    stops: z.array(gradientStopSchema).min(2).max(16),
  }),
  z.object({
    type: z.literal('radial-gradient'),
    centerX: unitIntervalSchema,
    centerY: unitIntervalSchema,
    radius: positiveNumberSchema.max(4),
    stops: z.array(gradientStopSchema).min(2).max(16),
  }),
  z.object({ type: z.literal('transparent') }),
  z.object({
    type: z.literal('texture'),
    textureId: idSchema,
    baseColor: cssColorSchema.optional(),
    opacity: unitIntervalSchema,
    scale: positiveNumberSchema.max(10),
  }),
  z.object({
    type: z.literal('image'),
    assetId: idSchema,
    fit: z.enum(['cover', 'contain', 'tile']),
    opacity: unitIntervalSchema,
    blur: nonNegativeNumberSchema.max(100).optional(),
  }),
]);

export const layerTransformSchema = z.object({
  x: finiteNumberSchema,
  y: finiteNumberSchema,
  width: nonNegativeNumberSchema,
  height: nonNegativeNumberSchema,
  rotation: finiteNumberSchema.min(-3600).max(3600),
  scaleX: finiteNumberSchema.refine((v) => v !== 0, 'scaleX cannot be zero.'),
  scaleY: finiteNumberSchema.refine((v) => v !== 0, 'scaleY cannot be zero.'),
});

export const shadowStyleSchema = z.object({
  color: cssColorSchema,
  offsetX: finiteNumberSchema,
  offsetY: finiteNumberSchema,
  blur: nonNegativeNumberSchema.max(300),
  spread: finiteNumberSchema.min(-100).max(200),
});

export const strokeStyleSchema = z.object({
  color: cssColorSchema,
  width: nonNegativeNumberSchema.max(100),
  dash: z.array(nonNegativeNumberSchema).max(8).optional(),
  lineCap: z.enum(['butt', 'round', 'square']).optional(),
  lineJoin: z.enum(['miter', 'round', 'bevel']).optional(),
});

export const textStyleSchema = z.object({
  fontFamily: z.string().trim().min(1).max(120),
  fontSize: positiveNumberSchema.max(512),
  fontWeight: positiveIntSchema.min(100).max(900),
  lineHeight: positiveNumberSchema.max(10),
  letterSpacing: finiteNumberSchema.min(-20).max(100).optional(),
  color: cssColorSchema,
  align: z.enum(['left', 'center', 'right']),
  verticalAlign: z.enum(['top', 'middle', 'bottom']).optional(),
  italic: z.boolean().optional(),
  underline: z.boolean().optional(),
});

export const canvasPaddingSchema = z.object({
  top: nonNegativeNumberSchema,
  right: nonNegativeNumberSchema,
  bottom: nonNegativeNumberSchema,
  left: nonNegativeNumberSchema,
});

export const guideLineSchema = z.object({
  id: idSchema,
  axis: z.enum(['x', 'y']),
  position: finiteNumberSchema,
});

const baseLayerShape = {
  id: idSchema,
  name: z.string().trim().min(1).max(120),
  visible: z.boolean(),
  locked: z.boolean(),
  opacity: unitIntervalSchema,
  transform: layerTransformSchema,
  parentId: idSchema.optional(),
  borderRadius: nonNegativeNumberSchema.max(1000).optional(),
  shadow: shadowStyleSchema.optional(),
  metadata: z
    .record(z.string(), z.union([z.string().max(256), finiteNumberSchema, z.boolean()]))
    .optional(),
};

export const imageLayerSchema = z.object({
  ...baseLayerShape,
  type: z.literal('image'),
  assetId: idSchema,
  fit: z.enum(['cover', 'contain', 'fill']),
  crop: rectangleSchema.optional(),
  border: strokeStyleSchema.optional(),
  filters: z
    .object({
      brightness: finiteNumberSchema.min(0).max(3).optional(),
      contrast: finiteNumberSchema.min(0).max(3).optional(),
      saturation: finiteNumberSchema.min(0).max(3).optional(),
      blur: nonNegativeNumberSchema.max(100).optional(),
    })
    .optional(),
});

export const textLayerSchema = z.object({
  ...baseLayerShape,
  type: z.literal('text'),
  text: z.string().max(10000),
  style: textStyleSchema,
  backgroundColor: cssColorSchema.optional(),
  padding: canvasPaddingSchema.optional(),
});

export const shapeLayerSchema = z.object({
  ...baseLayerShape,
  type: z.literal('shape'),
  shape: z.enum(['rect', 'ellipse', 'line', 'polygon', 'star']),
  fill: cssColorSchema.optional(),
  stroke: strokeStyleSchema.optional(),
  points: z.array(pointSchema).max(200).optional(),
});

export const annotationKindSchema = z.enum([
  'freehand',
  'line',
  'arrow',
  'curved-arrow',
  'rect',
  'ellipse',
  'label',
  'highlight',
  'step',
  'callout',
  'magnifier',
  'measurement',
]);

export const annotationLayerSchema = z.object({
  ...baseLayerShape,
  type: z.literal('annotation'),
  kind: annotationKindSchema,
  points: z.array(pointSchema).max(5000).optional(),
  controlPoints: z.array(pointSchema).max(20).optional(),
  text: z.string().max(2000).optional(),
  stepNumber: positiveIntSchema.max(999).optional(),
  stroke: strokeStyleSchema,
  fill: cssColorSchema.optional(),
  fontFamily: z.string().trim().min(1).max(120).optional(),
  fontSize: positiveNumberSchema.max(256).optional(),
  textColor: cssColorSchema.optional(),
  arrowHead: z.enum(['none', 'triangle', 'open', 'dot']).optional(),
  magnification: positiveNumberSchema.min(1).max(8).optional(),
  sourceRect: rectangleSchema.optional(),
  measurementLabel: z.string().max(64).optional(),
});

export const frameKindSchema = z.enum([
  'browser',
  'desktop',
  'mobile',
  'tablet',
  'window-minimal',
  'none',
]);

export const frameLayerSchema = z.object({
  ...baseLayerShape,
  type: z.literal('frame'),
  frameKind: frameKindSchema,
  theme: z.enum(['dark', 'light', 'custom']),
  title: z.string().max(120).optional(),
  addressLabel: z.string().max(200).optional(),
  backgroundColor: cssColorSchema.optional(),
  borderColor: cssColorSchema.optional(),
  chromeHeight: nonNegativeNumberSchema.max(200).optional(),
  padding: nonNegativeNumberSchema.max(400),
  showControls: z.boolean(),
  childLayerIds: z.array(idSchema).max(100),
});

export const redactionModeSchema = z.enum(['blur', 'pixelate', 'mask']);

export const redactionLayerSchema = z.object({
  ...baseLayerShape,
  type: z.literal('redaction'),
  mode: redactionModeSchema,
  intensity: positiveNumberSchema.max(100).optional(),
  color: cssColorSchema.optional(),
  reason: z.string().max(120).optional(),
  sanitized: z.boolean().optional(),
  targetLayerId: idSchema.optional(),
});

export const groupLayerSchema = z.object({
  ...baseLayerShape,
  type: z.literal('group'),
  childIds: z.array(idSchema).max(500),
  collapsed: z.boolean().optional(),
});

export const studioLayerSchema = z.discriminatedUnion('type', [
  imageLayerSchema,
  textLayerSchema,
  shapeLayerSchema,
  annotationLayerSchema,
  frameLayerSchema,
  redactionLayerSchema,
  groupLayerSchema,
]);

export const studioCanvasSchema = z.object({
  width: positiveNumberSchema.max(16384),
  height: positiveNumberSchema.max(16384),
  background: backgroundDefinitionSchema,
  padding: canvasPaddingSchema.optional(),
  borderRadius: nonNegativeNumberSchema.max(1000).optional(),
  shadow: shadowStyleSchema.optional(),
  guides: z.array(guideLineSchema).max(100).optional(),
});

export const studioDocumentSchema = z.object({
  schemaVersion: z.literal(STUDIO_DOCUMENT_SCHEMA_VERSION),
  id: idSchema,
  name: z.string().trim().min(1).max(160),
  canvas: studioCanvasSchema,
  layers: z.array(studioLayerSchema).max(2000),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
  revision: nonNegativeIntSchema,
});
