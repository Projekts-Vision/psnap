import { z } from 'zod';
import {
  cssColorSchema,
  finiteNumberSchema,
  idSchema,
  nonNegativeIntSchema,
  positiveNumberSchema,
  timestampSchema,
  unitIntervalSchema,
} from '@/shared/validation';
import { BRAND_KIT_SCHEMA_VERSION } from './types';

const localBrandAssetPathSchema = z
  .string()
  .min(1)
  .max(200)
  .regex(
    /^(?:\/|public\/)brand-kits\/[a-zA-Z0-9._-]+$/,
    'Logo path must live under /brand-kits/ or public/brand-kits/.',
  );

export const brandColorsSchema = z.object({
  primary: cssColorSchema,
  secondary: cssColorSchema,
  accent: cssColorSchema,
  background: cssColorSchema,
  surface: cssColorSchema,
  text: cssColorSchema,
  muted: cssColorSchema,
});

export const brandGradientStopSchema = z.object({
  offset: unitIntervalSchema,
  color: cssColorSchema,
});

export const brandGradientSchema = z.object({
  id: idSchema,
  name: z.string().trim().min(1).max(64),
  angleDeg: finiteNumberSchema.min(-360).max(360),
  stops: z.array(brandGradientStopSchema).min(2).max(10),
});

export const brandLogoRefSchema = z.object({
  id: idSchema,
  label: z.string().trim().min(1).max(64),
  assetPath: localBrandAssetPathSchema.optional(),
  assetId: idSchema.optional(),
  variant: z.enum(['light', 'dark', 'mark']),
});

export const brandFontsSchema = z.object({
  heading: z.string().trim().min(1).max(120),
  body: z.string().trim().min(1).max(120),
  mono: z.string().trim().min(1).max(120),
});

export const brandBackgroundPresetSchema = z.object({
  id: idSchema,
  name: z.string().trim().min(1).max(64),
  type: z.enum(['solid', 'gradient']),
  color: cssColorSchema.optional(),
  gradientId: idSchema.optional(),
  padding: nonNegativeIntSchema.max(400),
  borderRadius: nonNegativeIntSchema.max(200),
});

export const brandFrameStyleSchema = z.object({
  kind: z.enum(['browser', 'desktop', 'mobile', 'window-minimal', 'none']),
  backgroundColor: cssColorSchema,
  borderColor: cssColorSchema,
  borderRadius: nonNegativeIntSchema.max(120),
  showControls: z.boolean(),
});

export const brandAnnotationStyleSchema = z.object({
  strokeColor: cssColorSchema,
  fillColor: cssColorSchema,
  strokeWidth: positiveNumberSchema.max(32),
  fontFamily: z.string().trim().min(1).max(120),
});

export const brandWatermarkConfigSchema = z.object({
  enabled: z.boolean(),
  text: z.string().max(80).optional(),
  logoId: idSchema.optional(),
  position: z.enum(['top-left', 'top-right', 'bottom-left', 'bottom-right']),
  opacity: unitIntervalSchema,
});

export const brandKitSchema = z.object({
  schemaVersion: z.literal(BRAND_KIT_SCHEMA_VERSION),
  id: idSchema,
  name: z.string().trim().min(1).max(80),
  description: z.string().max(240).optional(),
  builtIn: z.boolean(),
  colors: brandColorsSchema,
  gradients: z.array(brandGradientSchema).max(20),
  logos: z.array(brandLogoRefSchema).max(12),
  fonts: brandFontsSchema,
  backgrounds: z.array(brandBackgroundPresetSchema).max(20),
  frameStyle: brandFrameStyleSchema,
  annotationStyle: brandAnnotationStyleSchema,
  watermark: brandWatermarkConfigSchema.optional(),
  canvasPresetIds: z.array(idSchema).max(20),
  filenamePattern: z.string().trim().min(1).max(120),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});
