import { z } from 'zod';
import {
  captureModeSchema,
  captureRequestSchema,
  captureResultSchema,
  captureWarningSchema,
  dimensionsSchema,
  jobStatusSchema,
} from '@/domain/capture';
import { serializedErrorSchema } from '@/shared/errors';
import {
  cssColorSchema,
  finiteNumberSchema,
  idSchema,
  imageMimeTypeSchema,
  nonNegativeIntSchema,
  positiveNumberSchema,
  timestampSchema,
} from '@/shared/validation';

export const assetKindSchema = z.enum([
  'image',
  'sanitized-image',
  'thumbnail',
  'logo',
  'texture',
  'export',
  'other',
]);

export const assetRecordSchema = z.object({
  id: idSchema,
  kind: assetKindSchema,
  mimeType: imageMimeTypeSchema,
  width: nonNegativeIntSchema,
  height: nonNegativeIntSchema,
  byteSize: nonNegativeIntSchema,
  sha256: z
    .string()
    .regex(/^[a-fA-F0-9]{64}$/)
    .optional(),
  sourceAssetId: idSchema.optional(),
  sanitized: z.boolean().optional(),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
  metadata: z
    .record(z.string(), z.union([z.string().max(256), finiteNumberSchema, z.boolean()]))
    .optional(),
});

export const thumbnailRecordSchema = z.object({
  id: idSchema,
  assetId: idSchema,
  mimeType: imageMimeTypeSchema,
  width: nonNegativeIntSchema,
  height: nonNegativeIntSchema,
  byteSize: nonNegativeIntSchema,
  updatedAt: timestampSchema,
});

export const captureRecordSchema = z.object({
  id: idSchema,
  title: z.string().trim().min(1).max(256),
  sourceUrl: z.string().max(2048).optional(),
  domain: z.string().trim().min(1).max(128),
  mode: captureModeSchema,
  assetIds: z.array(idSchema),
  primaryAssetId: idSchema,
  thumbnailId: idSchema.optional(),
  cssDimensions: dimensionsSchema,
  pixelDimensions: dimensionsSchema,
  devicePixelRatio: positiveNumberSchema,
  strategy: z.string().min(1).max(64),
  tags: z.array(z.string().trim().min(1).max(40)).max(50),
  favorite: z.boolean(),
  warnings: z.array(captureWarningSchema),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});

export const projectRecordSchema = z.object({
  id: idSchema,
  name: z.string().trim().min(1).max(160),
  documentId: idSchema,
  thumbnailId: idSchema.optional(),
  assetIds: z.array(idSchema),
  tags: z.array(z.string().trim().min(1).max(40)).max(50),
  favorite: z.boolean(),
  brandKitId: idSchema.optional(),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
  revision: nonNegativeIntSchema,
});

export const collectionRecordSchema = z.object({
  id: idSchema,
  name: z.string().trim().min(1).max(100),
  description: z.string().max(400).optional(),
  color: cssColorSchema.optional(),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});

export const collectionItemTypeSchema = z.enum(['capture', 'project']);

export const collectionItemRecordSchema = z.object({
  collectionId: idSchema,
  itemId: idSchema,
  itemType: collectionItemTypeSchema,
  order: nonNegativeIntSchema,
  addedAt: timestampSchema,
});

export const jobRecordSchema = z.object({
  id: idSchema,
  request: captureRequestSchema,
  status: jobStatusSchema,
  phase: z.string().min(1).max(64),
  percent: finiteNumberSchema.min(0).max(100),
  ownerTabId: nonNegativeIntSchema.optional(),
  warnings: z.array(captureWarningSchema),
  error: serializedErrorSchema.optional(),
  result: captureResultSchema.optional(),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
  completedAt: timestampSchema.optional(),
});
