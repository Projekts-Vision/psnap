import { z } from 'zod';
import {
  finiteNumberSchema,
  idSchema,
  nonNegativeIntSchema,
  nonNegativeNumberSchema,
  positiveIntSchema,
  positiveNumberSchema,
  timestampSchema,
} from '@/shared/validation';

export const captureModeSchema = z.enum([
  'viewport',
  'full-page',
  'region',
  'element',
  'container',
  'custom-viewport',
  'multi-region',
  'responsive',
]);

export const captureDestinationSchema = z.enum([
  'preview',
  'studio',
  'library',
  'download',
  'clipboard',
]);

export const dimensionsSchema = z.object({
  width: positiveNumberSchema,
  height: positiveNumberSchema,
});

export const pointSchema = z.object({
  x: finiteNumberSchema,
  y: finiteNumberSchema,
});

export const rectangleSchema = z.object({
  x: finiteNumberSchema,
  y: finiteNumberSchema,
  width: nonNegativeNumberSchema,
  height: nonNegativeNumberSchema,
});

export const cleanCaptureOptionsSchema = z.object({
  hiddenSelectors: z.array(z.string().trim().min(1).max(256)).max(100),
  freezeAnimations: z.boolean(),
});

export const containerCaptureOptionsSchema = z.object({
  selector: z.string().trim().min(1).max(256).optional(),
  maxScrollSteps: positiveIntSchema.max(500).optional(),
  includeStickyHeaders: z.boolean().optional(),
});

export const responsiveTargetSchema = z
  .object({
    id: idSchema.optional(),
    label: z.string().trim().min(1).max(64).optional(),
    name: z.string().trim().min(1).max(64).optional(),
    width: positiveNumberSchema.max(7680),
    height: positiveNumberSchema.max(4320),
    deviceScaleFactor: positiveNumberSchema.max(4).optional(),
    mobile: z.boolean().optional(),
    presetId: idSchema.optional(),
  })
  .refine(
    (target) => Boolean(target.label || target.name || target.id),
    'Responsive target requires a label, name, or id.',
  );

export const captureRequestSchema = z.object({
  id: idSchema,
  tabId: nonNegativeIntSchema,
  mode: captureModeSchema,
  viewport: dimensionsSchema.optional(),
  region: rectangleSchema.optional(),
  regions: z.array(rectangleSchema).max(50).optional(),
  elementSelector: z.string().trim().min(1).max(512).optional(),
  container: containerCaptureOptionsSchema.optional(),
  responsiveTargets: z.array(responsiveTargetSchema).max(12).optional(),
  deviceScaleFactor: positiveNumberSchema.max(4).optional(),
  delayMs: nonNegativeIntSchema.max(60000).optional(),
  fullPage: z.boolean().optional(),
  mobile: z.boolean().optional(),
  cleanCapture: cleanCaptureOptionsSchema.optional(),
  maxTileDimension: positiveIntSchema.max(16384).optional(),
  autoCopy: z.boolean().optional(),
  destination: captureDestinationSchema,
});

export const captureWarningCodeSchema = z.enum([
  'SEGMENTED_CANVAS',
  'DPR_CLAMPED',
  'STICKY_HEADER_DETECTED',
  'CROSS_ORIGIN_FRAME',
  'DYNAMIC_CONTENT',
  'SCROLL_RESTORE_PARTIAL',
  'EMULATION_UNAVAILABLE',
  'MEMORY_PRESSURE',
  'RATE_LIMITED',
  'VIRTUALIZED_CONTAINER',
  'FALLBACK_USED',
]);

export const captureWarningSchema = z.object({
  code: captureWarningCodeSchema,
  message: z.string().min(1).max(512),
  recoverable: z.boolean(),
  details: z.record(z.string(), z.unknown()).optional(),
});

export const captureResultSchema = z.object({
  captureId: idSchema,
  assetIds: z.array(idSchema),
  sourceUrl: z.string().max(2048).optional(),
  sourceTitle: z.string().max(512).optional(),
  cssDimensions: dimensionsSchema,
  pixelDimensions: dimensionsSchema,
  devicePixelRatio: positiveNumberSchema,
  strategy: z.string().min(1).max(64),
  createdAt: timestampSchema,
  durationMs: nonNegativeNumberSchema,
  warnings: z.array(captureWarningSchema),
  regionsCount: positiveIntSchema.optional(),
  tilesCount: positiveIntSchema.optional(),
  copiedToClipboard: z.boolean().optional(),
});

export const jobStatusSchema = z.enum([
  'idle',
  'preparing',
  'selecting',
  'capturing',
  'processing',
  'persisting',
  'completed',
  'failed',
  'cancelled',
  'interrupted',
]);

export const captureProgressSchema = z.object({
  jobId: idSchema,
  status: jobStatusSchema,
  phase: z.string().min(1).max(64),
  percent: finiteNumberSchema.min(0).max(100),
  completedTiles: nonNegativeIntSchema.optional(),
  totalTiles: positiveIntSchema.optional(),
  message: z.string().max(256).optional(),
});
