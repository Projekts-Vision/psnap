import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  buildMessageEnvelope,
  createValidatedMessageListener,
  EXTENSION_UI_SENDERS,
  PROTOCOL_VERSION,
  sendMessage,
  sendTabMessage,
  verifyMessageSender,
  type RegisteredRoute,
} from '@/messaging/transport';
import { PSNAP_ERROR_CODES, PSnapError } from '@/shared';

const RUNTIME_ID = 'psnap-test-extension-id';

describe('messaging/transport senderGuard & router', () => {
  const originalChrome = (globalThis as { chrome?: unknown }).chrome;

  afterEach(() => {
    (globalThis as { chrome?: unknown }).chrome = originalChrome;
    vi.useRealTimers();
  });

  it('classifies extension UI, offscreen, background, and content-script senders accurately', () => {
    expect(
      verifyMessageSender(
        { id: RUNTIME_ID, url: `chrome-extension://${RUNTIME_ID}/popup.html` },
        { runtimeId: RUNTIME_ID },
      ).kind,
    ).toBe('popup');

    expect(
      verifyMessageSender(
        { id: RUNTIME_ID, url: `chrome-extension://${RUNTIME_ID}/studio/index.html` },
        { runtimeId: RUNTIME_ID },
      ).kind,
    ).toBe('studio');

    expect(
      verifyMessageSender(
        { id: RUNTIME_ID, url: `chrome-extension://${RUNTIME_ID}/background.js` },
        { runtimeId: RUNTIME_ID },
      ).kind,
    ).toBe('background');

    expect(
      verifyMessageSender(
        { id: RUNTIME_ID, url: `chrome-extension://${RUNTIME_ID}/service-worker.js` },
        { runtimeId: RUNTIME_ID },
      ).kind,
    ).toBe('background');

    expect(
      verifyMessageSender(
        {
          id: RUNTIME_ID,
          tab: { id: 12 } as chrome.tabs.Tab,
          url: 'https://example.com',
          frameId: 0,
        },
        { runtimeId: RUNTIME_ID, requireTopFrame: true },
      ),
    ).toMatchObject({ kind: 'content', tabId: 12 });
  });

  it('rejects foreign extension IDs, unknown pages, disallowed roles, subframes, and tab mismatch', () => {
    expect(() => verifyMessageSender({ id: 'other-ext' }, { runtimeId: RUNTIME_ID })).toThrow(
      PSnapError,
    );

    expect(() =>
      verifyMessageSender(
        { id: RUNTIME_ID, url: `chrome-extension://${RUNTIME_ID}/unknown.html` },
        { runtimeId: RUNTIME_ID },
      ),
    ).toThrow(/unrecognized sender context/i);

    expect(() =>
      verifyMessageSender(
        { id: RUNTIME_ID, tab: { id: 5 } as chrome.tabs.Tab, url: 'https://example.com' },
        { runtimeId: RUNTIME_ID, allowedKinds: EXTENSION_UI_SENDERS },
      ),
    ).toThrow(/not permitted/i);

    expect(() =>
      verifyMessageSender(
        {
          id: RUNTIME_ID,
          tab: { id: 5 } as chrome.tabs.Tab,
          url: 'https://example.com',
          frameId: 2,
        },
        { runtimeId: RUNTIME_ID, requireTopFrame: true },
      ),
    ).toThrow(/sub-frame/i);

    expect(() =>
      verifyMessageSender(
        { id: RUNTIME_ID, tab: { id: 5 } as chrome.tabs.Tab, url: 'https://example.com' },
        { runtimeId: RUNTIME_ID, expectedTabId: 99 },
      ),
    ).toThrow(/tab ownership mismatch/i);
  });

  it('validates protocol version, sender policy, and Zod payload inside createValidatedMessageListener', async () => {
    const routes = new Map<string, RegisteredRoute>([
      [
        'PING',
        {
          schema: z.object({ count: z.number().int().positive() }),
          policy: { allowedKinds: ['popup'] },
          handler: async (payload) => ({ echoed: (payload as { count: number }).count }),
        },
      ],
    ]);

    const listener = createValidatedMessageListener(routes, { runtimeId: RUNTIME_ID });

    // Unknown type returns false synchronously so Chrome keeps searching other listeners.
    expect(listener({ type: 'UNKNOWN' }, { id: RUNTIME_ID }, vi.fn())).toBe(false);

    const popupSender = {
      id: RUNTIME_ID,
      url: `chrome-extension://${RUNTIME_ID}/popup.html`,
    } as chrome.runtime.MessageSender;

    // Valid call
    const okResp = await new Promise<unknown>((resolve) => {
      const asyncFlag = listener(
        buildMessageEnvelope('PING', { count: 3 }, 'r1'),
        popupSender,
        resolve,
      );
      expect(asyncFlag).toBe(true);
    });
    expect(okResp).toEqual({ ok: true, requestId: 'r1', data: { echoed: 3 } });

    // Bad payload
    const badPayload = (await new Promise<unknown>((resolve) => {
      listener(buildMessageEnvelope('PING', { count: -1 }, 'r2'), popupSender, resolve);
    })) as { ok: false; error: { code: string } };
    expect(badPayload.ok).toBe(false);
    expect(badPayload.error.code).toBe(PSNAP_ERROR_CODES.VALIDATION_FAILED);

    // Bad protocolVersion
    const badProto = (await new Promise<unknown>((resolve) => {
      listener(
        {
          protocolVersion: PROTOCOL_VERSION + 9,
          requestId: 'r3',
          type: 'PING',
          payload: { count: 1 },
        },
        popupSender,
        resolve,
      );
    })) as { ok: false; error: { code: string } };
    expect(badProto.ok).toBe(false);
    expect(badProto.error.code).toBe(PSNAP_ERROR_CODES.INVALID_MESSAGE);
  });

  it('completes sendMessage and sendTabMessage round trips and rejects mismatched requestId or schema', async () => {
    const mockSend = vi.fn(async (env: { requestId: string }) => ({
      ok: true,
      requestId: env.requestId,
      data: { value: 42 },
    }));
    const mockTabSend = vi.fn(async (_tabId: number, _env: { requestId: string }) => ({
      ok: true,
      requestId: 'wrong-id',
      data: { value: 42 },
    }));

    (globalThis as { chrome?: unknown }).chrome = {
      runtime: { id: RUNTIME_ID, sendMessage: mockSend },
      tabs: { sendMessage: mockTabSend },
    };

    const result = await sendMessage(
      'GET_VALUE',
      { key: 'a' },
      {
        responseSchema: z.object({ value: z.number() }),
      },
    );
    expect(result).toEqual({ value: 42 });

    await expect(sendTabMessage(7, 'TAB_PING', {})).rejects.toSatisfy(
      (err: unknown) => err instanceof PSnapError && err.code === PSNAP_ERROR_CODES.INVALID_MESSAGE,
    );

    mockSend.mockResolvedValueOnce({
      ok: true,
      requestId: 'req-x',
      data: { wrong: true } as unknown as { value: number },
    });
    await expect(
      sendMessage(
        'GET_VALUE',
        {},
        { requestId: 'req-x', responseSchema: z.object({ value: z.number() }) },
      ),
    ).rejects.toThrow(/schema mismatch/i);
  });
});
