import { z } from 'zod';
import { idSchema, nonNegativeIntSchema, timestampSchema } from '@/shared/validation';
import { exportImageFormatSchema } from './schemas';
import type { ExportImageFormat } from './types';

export type StepExportFormat = ExportImageFormat | 'pdf' | 'markdown' | 'combined-image';

export interface StepItem {
  id: string;
  order: number;
  title: string;
  caption: string;
  captureId?: string;
  assetId: string;
  thumbnailId?: string;
  annotationsCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface StepSession {
  id: string;
  title: string;
  description?: string;
  steps: StepItem[];
  brandKitId?: string;
  exportFormat: StepExportFormat;
  createdAt: number;
  updatedAt: number;
}

export const stepExportFormatSchema = z.union([
  exportImageFormatSchema,
  z.enum(['pdf', 'markdown', 'combined-image']),
]);

export const stepItemSchema = z.object({
  id: idSchema,
  order: nonNegativeIntSchema,
  title: z.string().trim().min(1).max(160),
  caption: z.string().max(1000),
  captureId: idSchema.optional(),
  assetId: idSchema,
  thumbnailId: idSchema.optional(),
  annotationsCount: nonNegativeIntSchema,
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});

export const stepSessionSchema = z.object({
  id: idSchema,
  title: z.string().trim().min(1).max(160),
  description: z.string().max(600).optional(),
  steps: z.array(stepItemSchema).max(200),
  brandKitId: idSchema.optional(),
  exportFormat: stepExportFormatSchema,
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});

export function renumberSteps(steps: readonly StepItem[]): StepItem[] {
  return steps.map((step, index) => (step.order === index ? step : { ...step, order: index }));
}

export function addStep(session: StepSession, step: StepItem, now = Date.now()): StepSession {
  const steps = renumberSteps([...session.steps, step]);
  return { ...session, steps, updatedAt: now };
}

export function removeStep(session: StepSession, stepId: string, now = Date.now()): StepSession {
  const steps = renumberSteps(session.steps.filter((step) => step.id !== stepId));
  return { ...session, steps, updatedAt: now };
}

export function reorderSteps(
  session: StepSession,
  fromIndex: number,
  toIndex: number,
  now = Date.now(),
): StepSession {
  if (fromIndex < 0 || fromIndex >= session.steps.length) {
    return session;
  }
  const clampedTarget = Math.max(0, Math.min(toIndex, session.steps.length - 1));
  if (fromIndex === clampedTarget) {
    return session;
  }
  const next = [...session.steps];
  const [moved] = next.splice(fromIndex, 1);
  if (!moved) {
    return session;
  }
  next.splice(clampedTarget, 0, moved);
  return { ...session, steps: renumberSteps(next), updatedAt: now };
}
