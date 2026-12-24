import { z } from 'zod';
import { PSNAP_ERROR_CODES, type PSnapErrorCode } from './codes';

export interface SerializedError {
  code: string;
  message: string;
  recoverable: boolean;
}

export const serializedErrorSchema = z.object({
  code: z.string().min(1),
  message: z.string().min(1),
  recoverable: z.boolean(),
});

export interface PSnapErrorOptions {
  code: PSnapErrorCode;
  message: string;
  recoverable?: boolean;
  details?: Readonly<Record<string, unknown>>;
  cause?: unknown;
}

export class PSnapError extends Error {
  readonly code: PSnapErrorCode;
  readonly recoverable: boolean;
  readonly details?: Readonly<Record<string, unknown>>;

  constructor(options: PSnapErrorOptions) {
    super(options.message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'PSnapError';
    this.code = options.code;
    this.recoverable = options.recoverable ?? false;
    this.details = options.details;
  }

  toPayload(): SerializedError {
    return {
      code: this.code,
      message: this.message,
      recoverable: this.recoverable,
    };
  }
}

export function isPSnapError(value: unknown): value is PSnapError {
  return value instanceof PSnapError;
}

export function toPSnapError(
  error: unknown,
  fallbackCode: PSnapErrorCode = PSNAP_ERROR_CODES.UNKNOWN,
  recoverable = false,
): PSnapError {
  if (isPSnapError(error)) {
    return error;
  }
  const message =
    error instanceof Error && error.message.trim().length > 0
      ? error.message
      : typeof error === 'string' && error.trim().length > 0
        ? error
        : 'Unexpected error occurred.';
  return new PSnapError({
    code: fallbackCode,
    message,
    recoverable,
    cause: error,
  });
}
