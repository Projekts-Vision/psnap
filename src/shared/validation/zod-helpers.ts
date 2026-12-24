import { z } from 'zod';
import { PSNAP_ERROR_CODES, PSnapError, type PSnapErrorCode } from '../errors';

export const nonEmptyStringSchema = z.string().trim().min(1);
export const idSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._:-]*$/, 'Identifier contains invalid characters.');
export const timestampSchema = z.number().int().nonnegative();
export const finiteNumberSchema = z.number().finite();
export const positiveNumberSchema = z.number().finite().positive();
export const nonNegativeNumberSchema = z.number().finite().nonnegative();
export const positiveIntSchema = z.number().int().positive();
export const nonNegativeIntSchema = z.number().int().nonnegative();
export const unitIntervalSchema = z.number().finite().min(0).max(1);

export const hexColorSchema = z
  .string()
  .regex(
    /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/,
    'Invalid hex color.',
  );

export const cssColorSchema = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .refine(
    (value) => !/(?:url\s*\(|expression\s*\(|javascript:|;)/i.test(value),
    'Unsafe CSS color value.',
  );

export const safeUrlSchema = z
  .string()
  .trim()
  .min(1)
  .max(2048)
  .refine((value) => {
    try {
      const parsed = new URL(value);
      return (
        parsed.protocol === 'https:' ||
        parsed.protocol === 'http:' ||
        parsed.protocol === 'chrome-extension:'
      );
    } catch {
      return false;
    }
  }, 'URL must use http, https, or chrome-extension protocol.');

export const imageMimeTypeSchema = z.enum([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/svg+xml',
]);

export type SafeParseOutcome<T> = { ok: true; data: T } | { ok: false; error: PSnapError };

function formatZodIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => {
      const path = issue.path.length > 0 ? issue.path.join('.') : 'root';
      return `${path}: ${issue.message}`;
    })
    .join('; ');
}

export function safeParseWithError<T>(
  schema: z.ZodType<T>,
  input: unknown,
  code: PSnapErrorCode = PSNAP_ERROR_CODES.VALIDATION_FAILED,
): SafeParseOutcome<T> {
  const result = schema.safeParse(input);
  if (result.success) {
    return { ok: true, data: result.data };
  }
  return {
    ok: false,
    error: new PSnapError({
      code,
      message: formatZodIssues(result.error),
      recoverable: true,
    }),
  };
}

export function assertValid<T>(
  schema: z.ZodType<T>,
  input: unknown,
  code: PSnapErrorCode = PSNAP_ERROR_CODES.VALIDATION_FAILED,
): T {
  const outcome = safeParseWithError(schema, input, code);
  if (!outcome.ok) {
    throw outcome.error;
  }
  return outcome.data;
}
