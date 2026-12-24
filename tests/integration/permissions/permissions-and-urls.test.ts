import { afterEach, describe, expect, it, vi } from 'vitest';
import { CaptureRateLimiter } from '@/application/orchestration/rateLimiter';
import { assertCapturableUrl, checkRestrictedUrl } from '@/platform/chrome/restrictedUrl';
import {
  getAllPermissionStatuses,
  hasDebuggerPermission,
  requestDebuggerPermission,
  revokeDebuggerPermission,
  runWithDebuggerFallback,
} from '@/platform/permissions';

describe('restricted URL guard', () => {
  it('allows standard http/https URLs', () => {
    expect(checkRestrictedUrl('https://example.com/page').restricted).toBe(false);
    expect(checkRestrictedUrl('http://127.0.0.1:4173/fixture.html').restricted).toBe(false);
    expect(() => assertCapturableUrl('https://example.com')).not.toThrow();
  });

  it('blocks browser internal schemes, Web Store, empty, and invalid URLs', () => {
    expect(checkRestrictedUrl('').reason).toBe('empty');
    expect(checkRestrictedUrl('chrome://settings').reason).toBe('chrome-internal');
    expect(checkRestrictedUrl('chrome-extension://abcdef/popup.html').reason).toBe(
      'chrome-extension',
    );
    expect(checkRestrictedUrl('edge://flags').reason).toBe('edge-internal');
    expect(checkRestrictedUrl('about:blank').reason).toBe('browser-internal');
    expect(checkRestrictedUrl('devtools://devtools/bundled/inspector.html').reason).toBe(
      'devtools',
    );
    expect(checkRestrictedUrl('view-source:https://example.com').reason).toBe('view-source');
    expect(checkRestrictedUrl('https://chromewebstore.google.com/detail/xyz').reason).toBe(
      'chrome-web-store',
    );
    expect(checkRestrictedUrl('file:///tmp/test.html').reason).toBe('file-permission-required');
    expect(() => assertCapturableUrl('chrome://extensions')).toThrow(/Chrome internal/i);
  });

  it('flags PDF viewer URLs as visible-capture-only', () => {
    const check = checkRestrictedUrl('https://example.com/report.pdf');
    expect(check.restricted).toBe(true);
    expect(check.reason).toBe('pdf-viewer');
    expect(check.allowsVisibleCaptureOnly).toBe(true);
    expect(() => assertCapturableUrl('https://example.com/report.pdf')).toThrow();
    expect(() =>
      assertCapturableUrl('https://example.com/report.pdf', { allowVisibleOnlyPdf: true }),
    ).not.toThrow();
  });
});

describe('permissions & debugger fallback', () => {
  const originalChrome = (globalThis as { chrome?: unknown }).chrome;

  afterEach(() => {
    (globalThis as { chrome?: unknown }).chrome = originalChrome;
  });

  it('returns false cleanly when chrome.permissions is missing', async () => {
    delete (globalThis as { chrome?: unknown }).chrome;
    expect(await hasDebuggerPermission()).toBe(false);
    expect(await requestDebuggerPermission()).toBe(false);
    expect(await revokeDebuggerPermission()).toBe(false);
  });

  it('falls back when debugger emulation toggle is disabled or debugger throws', async () => {
    const store = new Map<string, unknown>();
    const contains = vi.fn(async () => false);
    const request = vi.fn(async () => false);
    const remove = vi.fn(async () => true);
    const storageLocal = {
      get: vi.fn(async (key: string) => ({ [key]: store.get(key) })),
      set: vi.fn(async (items: Record<string, unknown>) => {
        for (const [k, v] of Object.entries(items)) store.set(k, v);
      }),
      remove: vi.fn(async (key: string) => {
        store.delete(key);
      }),
    };
    (globalThis as { chrome?: unknown }).chrome = {
      permissions: { contains, request, remove },
      storage: { local: storageLocal },
    };

    const denied = await runWithDebuggerFallback({
      requestIfMissing: true,
      withDebugger: async () => 'cdp',
      withoutDebugger: async () => 'fallback',
    });
    expect(denied.usedDebugger).toBe(false);
    expect(denied.value).toBe('fallback');
    // Static MV3 debugger never calls chrome.permissions.request
    expect(request).not.toHaveBeenCalled();

    // Manifest has debugger and user enables the in-app gate, but debugger throws at runtime
    contains.mockResolvedValue(true);
    expect(await requestDebuggerPermission()).toBe(true);
    const runtimeError = await runWithDebuggerFallback({
      withDebugger: async () => {
        throw new Error('tab detached');
      },
      withoutDebugger: async () => 'safe-fallback',
    });
    expect(runtimeError.usedDebugger).toBe(false);
    expect(runtimeError.value).toBe('safe-fallback');
    expect(runtimeError.fallbackReason).toContain('tab detached');

    const statuses = await getAllPermissionStatuses();
    expect(statuses.length).toBeGreaterThan(0);
    // Static MV3 debugger cannot be removed via chrome.permissions.remove; disables in-app gate instead
    expect(await revokeDebuggerPermission()).toBe(false);
  });
});

describe('CaptureRateLimiter', () => {
  it('enforces >=550ms spacing between sequential capture calls', async () => {
    let clock = 1000;
    const sleeps: number[] = [];
    const limiter = new CaptureRateLimiter({
      minIntervalMs: 550,
      now: () => clock,
      sleep: async (ms) => {
        sleeps.push(ms);
        clock += ms;
      },
    });

    await limiter.schedule(async () => 'first');
    clock += 100; // only 100ms elapsed
    await limiter.schedule(async () => 'second');

    expect(sleeps).toEqual([450]);
    expect(limiter.getLastCaptureAt()).toBe(1550);
  });

  it('aborts cleanly and keeps queue usable after a rejected task', async () => {
    const limiter = new CaptureRateLimiter({
      now: () => 5000,
      sleep: async () => undefined,
    });

    const controller = new AbortController();
    controller.abort();
    await expect(limiter.schedule(async () => 'never', controller.signal)).rejects.toThrow(
      /cancel/i,
    );

    await expect(
      limiter.schedule(async () => {
        throw new Error('transient');
      }),
    ).rejects.toThrow('transient');

    await expect(limiter.schedule(async () => 'recovered')).resolves.toBe('recovered');
  });
});
