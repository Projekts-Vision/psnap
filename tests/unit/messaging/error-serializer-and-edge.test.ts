import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildErrorResponse,
  parseEnvelope,
  PROTOCOL_VERSION,
  sanitizeErrorMessage,
  sendMessage,
  serializeSafeError,
  toUnauthorizedSenderError,
} from '@/messaging/transport';
import { z } from 'zod';
import { PSNAP_ERROR_CODES, PSnapError } from '@/shared';

describe('messaging errorSerializer & edge cases', () => {
  const originalChrome = (globalThis as { chrome?: unknown }).chrome;

  afterEach(() => {
    (globalThis as { chrome?: unknown }).chrome = originalChrome;
    vi.useRealTimers();
  });

  it('sanitizes inline URLs, data URLs, secret assignments, base64 chunks, and long messages', () => {
    const raw = `Failed https://example.com/a?token=secret123 data:image/png;base64,abc token=mysecret ${'B'.repeat(150)}`;
    const safe = sanitizeErrorMessage(raw);
    expect(safe).not.toContain('secret123');
    expect(safe).not.toContain('mysecret');
    expect(safe).toContain('[REDACTED_DATA_URL]');
    expect(safe).toContain('[REDACTED_BASE64]');

    const long = sanitizeErrorMessage('x'.repeat(400));
    expect(long.length).toBeLessThanOrEqual(281);
    expect(sanitizeErrorMessage('   ')).toBe('Unexpected error occurred.');
  });

  it('serializes PSnapError, AbortError, Error, string, and unknown values safely', () => {
    const psnap = serializeSafeError(
      new PSnapError({ code: PSNAP_ERROR_CODES.TAB_BUSY, message: 'busy', recoverable: true }),
    );
    expect(psnap).toEqual({ code: PSNAP_ERROR_CODES.TAB_BUSY, message: 'busy', recoverable: true });

    const abort = serializeSafeError(new DOMException('cancel', 'AbortError'));
    expect(abort.code).toBe(PSNAP_ERROR_CODES.CAPTURE_CANCELLED);
    expect(abort.recoverable).toBe(true);

    expect(serializeSafeError(new Error('oops')).message).toBe('oops');
    expect(serializeSafeError('raw msg').message).toBe('raw msg');
    expect(serializeSafeError(12345).message).toBe('Unexpected error occurred.');

    const unauth = toUnauthorizedSenderError('bad sender token=xyz');
    expect(unauth.code).toBe(PSNAP_ERROR_CODES.UNAUTHORIZED_SENDER);
    expect(unauth.message).not.toContain('xyz');

    expect(buildErrorResponse('req-1', 'boom').ok).toBe(false);
  });

  it('parseEnvelope rejects invalid shape and unsupported protocolVersion', () => {
    const schema = z.object({
      protocolVersion: z.number(),
      requestId: z.string(),
      type: z.literal('TEST'),
      payload: z.object({ ok: z.boolean() }),
    });
    expect(() => parseEnvelope({ bad: true }, schema)).toThrow(PSnapError);
    expect(() =>
      parseEnvelope(
        {
          protocolVersion: PROTOCOL_VERSION + 1,
          requestId: 'r',
          type: 'TEST',
          payload: { ok: true },
        },
        schema,
      ),
    ).toThrow(/Unsupported protocol version/i);
    expect(
      parseEnvelope(
        { protocolVersion: PROTOCOL_VERSION, requestId: 'r', type: 'TEST', payload: { ok: true } },
        schema,
      ).requestId,
    ).toBe('r');
  });

  it('times out sendMessage and handles error responses & missing runtime cleanly', async () => {
    delete (globalThis as { chrome?: unknown }).chrome;
    await expect(sendMessage('PING', {})).rejects.toThrow(/unavailable/i);

    (globalThis as { chrome?: unknown }).chrome = {
      runtime: {
        sendMessage: vi.fn(async () => ({
          ok: false,
          requestId: 'r1',
          error: {
            code: PSNAP_ERROR_CODES.PERMISSION_DENIED,
            message: 'denied',
            recoverable: true,
          },
        })),
      },
    };
    await expect(sendMessage('PING', {}, { requestId: 'r1' })).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof PSnapError && err.code === PSNAP_ERROR_CODES.PERMISSION_DENIED,
    );

    vi.useFakeTimers();
    (globalThis as { chrome?: unknown }).chrome = {
      runtime: { sendMessage: vi.fn(() => new Promise(() => undefined)) },
    };
    const p = sendMessage('SLOW', {}, { timeoutMs: 50 });
    vi.advanceTimersByTime(60);
    await expect(p).rejects.toSatisfy(
      (err: unknown) => err instanceof PSnapError && err.code === PSNAP_ERROR_CODES.CAPTURE_TIMEOUT,
    );
  });
});
