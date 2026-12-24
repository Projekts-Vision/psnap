import type { CaptureMode } from '@/domain/capture';

export const RECIPE_SCHEMA_VERSION = 1;

export type ExportImageFormat = 'png' | 'jpeg' | 'webp';

export interface CaptureRecipe {
  schemaVersion: number;
  id: string;
  name: string;
  description?: string;
  capture: {
    mode: CaptureMode;
    viewportPresetId?: string;
    delayMs: number;
    scaleFactor: number;
  };
  pageAdjustments: {
    hiddenSelectors: string[];
    freezeAnimations: boolean;
  };
  composition: {
    templateId?: string;
    brandKitId?: string;
    canvasPresetId?: string;
  };
  export: {
    format: ExportImageFormat;
    quality?: number;
    filenamePattern: string;
  };
  createdAt: number;
  updatedAt: number;
}
