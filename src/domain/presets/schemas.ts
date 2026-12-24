import { z } from 'zod';
import {
  idSchema,
  nonNegativeIntSchema,
  positiveIntSchema,
  positiveNumberSchema,
  timestampSchema,
} from '@/shared/validation';
import { PRESET_SCHEMA_VERSION } from './types';

export const presetCategorySchema = z.enum([
  'desktop',
  'mobile-tablet',
  'social',
  'creative',
  'custom',
]);

export const viewportPresetSchema = z.object({
  schemaVersion: z.literal(PRESET_SCHEMA_VERSION),
  id: idSchema,
  name: z.string().trim().min(1).max(80),
  category: presetCategorySchema,
  width: positiveIntSchema.max(7680),
  height: positiveIntSchema.max(4320),
  defaultScaleFactor: positiveNumberSchema.max(4),
  mobile: z.boolean().optional(),
  description: z.string().max(240).optional(),
  aspectRatioLabel: z.string().min(1).max(20),
  builtIn: z.boolean(),
  favorite: z.boolean(),
  lastUsedAt: timestampSchema.optional(),
  order: nonNegativeIntSchema,
  tags: z.array(z.string().trim().min(1).max(32)).max(12),
});
