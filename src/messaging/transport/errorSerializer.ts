import {
  isPSnapError,
  PSNAP_ERROR_CODES,
  PSnapError,
  redactLogValue,
  type PSnapErrorCode,
  type SerializedError,
} from '@/shared';

const MAX_MESSAGE_LENGTH = 280;
const INLINE_URL_PATTERN = /https?:\/\/[^\s"'<>)]+/gi;
const DATA_URL_INLINE_PATTERN = /data:[a-z0-9/+.-]+(?:;[a-z0-9=-]+)*,[^\s"'<>)]*/gi;
const BASE64_CHUNK_PATTERN = /[A-Za-z0-9+/=_-]{128,}/g;
const SENSITIVE_ASSIGNMENT_PATTERN =
  /\b(token|access_token|refresh_token|secret|password|passwd|api_key|apikey|authorization|cookie|session|auth)\s*[:=]\s*[^\s,;&"']+/gi;

export function sanitizeErrorMessage(message: string): string {
  const withoutDataUrls = message.replace(DATA_URL_INLINE_PATTERN, '[REDACTED_DATA_URL]');
  const withoutUrls = withoutDataUrls.replace(INLINE_URL_PATTERN, (match) => {
    const redacted = redactLogValue(match);
    return typeof redacted === 'string' ? redacted : '[REDACTED_URL]';
  });
  const withoutSecrets = withoutUrls.replace(SENSITIVE_ASSIGNMENT_PATTERN, '$1=[REDACTED]');
  const withoutBase64 = withoutSecrets.replace(BASE64_CHUNK_PATTERN, '[REDACTED_BASE64]');
  const singleLine = withoutBase64.replace(/\s+/g, ' ').trim();
  if (singleLine.length <= MAX_MESSAGE_LENGTH) {
    return singleLine || 'Unexpected error occurred.';
  }
  return `${singleLine.slice(0, MAX_MESSAGE_LENGTH)}…`;
}

export function serializeSafeError(
  error: unknown,
  fallbackCode: PSnapErrorCode = PSNAP_ERROR_CODES.UNKNOWN,
  defaultRecoverable = false,
): SerializedError {
  if (isPSnapError(error)) {
    return {
      code: error.code,
      message: sanitizeErrorMessage(error.message),
      recoverable: error.recoverable,
    };
  }
  if (error instanceof DOMException && error.name === 'AbortError') {
    return {
      code: PSNAP_ERROR_CODES.CAPTURE_CANCELLED,
      message: 'Operation was cancelled.',
      recoverable: true,
    };
  }
  if (error instanceof Error) {
    return {
      code: fallbackCode,
      message: sanitizeErrorMessage(error.message),
      recoverable: defaultRecoverable,
    };
  }
  if (typeof error === 'string') {
    return {
      code: fallbackCode,
      message: sanitizeErrorMessage(error),
      recoverable: defaultRecoverable,
    };
  }
  return {
    code: fallbackCode,
    message: 'Unexpected error occurred.',
    recoverable: defaultRecoverable,
  };
}

export function toUnauthorizedSenderError(message: string): PSnapError {
  return new PSnapError({
    code: PSNAP_ERROR_CODES.UNAUTHORIZED_SENDER,
    message: sanitizeErrorMessage(message),
    recoverable: false,
  });
}
