import { describe, expect, it } from 'vitest';
import {
  createErrorResponse,
  createMessageEnvelope,
  createSuccessResponse,
  PROTOCOL_VERSION,
} from '@/messaging/contracts';
import { isSenderAllowed, validateMessage, validateMessageResponse } from '@/messaging/validation';

describe('messaging contracts & Zod validation', () => {
  it('validates well-formed envelopes and rejects tampered protocol/payloads', () => {
    const env = createMessageEnvelope('capture:cancel', { jobId: 'job-1', reason: 'esc' }, 'req-1');
    expect(env.protocolVersion).toBe(PROTOCOL_VERSION);

    const ok = validateMessage(env);
    expect(ok.ok).toBe(true);

    const badVersion = validateMessage({ ...env, protocolVersion: 999 });
    expect(badVersion.ok).toBe(false);

    const badType = validateMessage({ ...env, type: 'capture:rm-rf' });
    expect(badType.ok).toBe(false);

    const badPayload = validateMessage({
      ...env,
      type: 'overlay:select',
      payload: {
        jobId: 'j1',
        regions: [],
        viewport: { width: 100, height: 100 },
        devicePixelRatio: 1,
      },
    });
    expect(badPayload.ok).toBe(false);
  });

  it('validates success and error message responses', () => {
    const okResp = createSuccessResponse('req-1', { jobId: 'job-1' });
    expect(validateMessageResponse(okResp).ok).toBe(true);

    const errResp = createErrorResponse('req-1', {
      code: 'PERMISSION_DENIED',
      message: 'Debugger denied',
      recoverable: true,
    });
    expect(validateMessageResponse(errResp).ok).toBe(true);

    expect(validateMessageResponse({ ok: 'yes' }).ok).toBe(false);
  });

  it('checks sender allowlist for privileged vs content-script messages', () => {
    expect(isSenderAllowed('capture:start', 'popup')).toBe(true);
    expect(isSenderAllowed('capture:start', 'content')).toBe(false);
    expect(isSenderAllowed('overlay:select', 'content')).toBe(true);
  });
});
