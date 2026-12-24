import { z } from 'zod';
import { captureModeSchema } from '@/domain/capture';
import {
  idSchema,
  nonNegativeIntSchema,
  positiveNumberSchema,
  timestampSchema,
  unitIntervalSchema,
} from '@/shared/validation';
import { RECIPE_SCHEMA_VERSION } from './types';

export const exportImageFormatSchema = z.enum(['png', 'jpeg', 'webp']);

const safeSelectorSchema = z
  .string()
  .trim()
  .min(1)
  .max(256)
  .refine(
    (selector) => !/(?:<script|javascript:|expression\s*\()/i.test(selector),
    'Selector contains disallowed content.',
  );

export const captureRecipeSchema = z
  .object({
    schemaVersion: z.literal(RECIPE_SCHEMA_VERSION),
    id: idSchema,
    name: z.string().trim().min(1).max(100),
    description: z.string().max(300).optional(),
    capture: z
      .object({
        mode: captureModeSchema,
        viewportPresetId: idSchema.optional(),
        delayMs: nonNegativeIntSchema.max(60000),
        scaleFactor: positiveNumberSchema.max(4),
      })
      .strict(),
    pageAdjustments: z
      .object({
        hiddenSelectors: z.array(safeSelectorSchema).max(100),
        freezeAnimations: z.boolean(),
      })
      .strict(),
    composition: z
      .object({
        templateId: idSchema.optional(),
        brandKitId: idSchema.optional(),
        canvasPresetId: idSchema.optional(),
      })
      .strict(),
    export: z
      .object({
        format: exportImageFormatSchema,
        quality: unitIntervalSchema.optional(),
        filenamePattern: z.string().trim().min(1).max(160),
      })
      .strict(),
    createdAt: timestampSchema,
    updatedAt: timestampSchema,
  })
  .strict();
