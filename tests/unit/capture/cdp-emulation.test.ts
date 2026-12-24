import { describe, expect, it, vi } from 'vitest';
import {
  CDP_PROTOCOL_VERSION,
  CdpEmulationSession,
  CdpUnavailableError,
  detachAllOrphanSessions,
  detachOrphanSession,
  getActiveDebuggedTabs,
  type CdpDebuggerAdapter,
} from '@/capture/emulation';

function createMockAdapter(overrides: Partial<CdpDebuggerAdapter> = {}): CdpDebuggerAdapter & {
  calls: Array<{ fn: string; tabId?: number; method?: string; params?: Record<string, unknown> }>;
} {
  const calls: Array<{
    fn: string;
    tabId?: number;
    method?: string;
    params?: Record<string, unknown>;
  }> = [];

  return {
    calls,
    isAvailable: vi.fn(async () => true),
    attach: vi.fn(async (tabId: number) => {
      calls.push({ fn: 'attach', tabId });
    }),
    detach: vi.fn(async (tabId: number) => {
      calls.push({ fn: 'detach', tabId });
    }),
    sendCommand: vi.fn(async (tabId: number, method: string, params?: Record<string, unknown>) => {
      calls.push({ fn: 'sendCommand', tabId, method, params });
      if (method === 'Page.captureScreenshot') {
        return { data: 'iVBORw0KGgo=' } as never;
      }
      if (method === 'Page.getLayoutMetrics') {
        return {
          cssContentSize: { width: 1440, height: 2400 },
          cssVisualViewport: { clientWidth: 1440, clientHeight: 900, scale: 1 },
        } as never;
      }
      return {} as never;
    }),
    ...overrides,
  };
}

describe('CdpEmulationSession', () => {
  it('attaches, applies device/touch metrics, captures, clears metrics, and detaches cleanly', async () => {
    const adapter = createMockAdapter();
    const session = new CdpEmulationSession(42, adapter);

    const shot = await session.run(async (s) => {
      expect(s.isAttached).toBe(true);
      expect(getActiveDebuggedTabs()).toContain(42);
      await s.setDeviceMetrics({
        width: 390,
        height: 844,
        deviceScaleFactor: 2,
        mobile: true,
        touchEnabled: true,
      });
      const metrics = await s.getLayoutMetrics();
      expect(metrics.contentSize).toEqual({ width: 1440, height: 2400 });
      return s.captureScreenshot({ format: 'png' });
    });

    expect(shot.data).toBe('iVBORw0KGgo=');
    expect(session.isAttached).toBe(false);
    expect(getActiveDebuggedTabs()).not.toContain(42);
    expect(adapter.attach).toHaveBeenCalledWith(42, CDP_PROTOCOL_VERSION);
    expect(adapter.detach).toHaveBeenCalledTimes(1);

    const methods = adapter.calls.filter((c) => c.fn === 'sendCommand').map((c) => c.method);
    expect(methods).toEqual([
      'Emulation.setDeviceMetricsOverride',
      'Emulation.setTouchEmulationEnabled',
      'Page.getLayoutMetrics',
      'Page.captureScreenshot',
      'Emulation.setTouchEmulationEnabled',
      'Emulation.clearDeviceMetricsOverride',
    ]);
  });

  it('guarantees detach() when callback throws an error', async () => {
    const adapter = createMockAdapter();
    const session = new CdpEmulationSession(77, adapter);

    await expect(
      session.run(async (s) => {
        await s.setDeviceMetrics({ width: 1280, height: 720, deviceScaleFactor: 1 });
        throw new Error('simulated cancel/failure');
      }),
    ).rejects.toThrow('simulated cancel/failure');

    expect(session.isAttached).toBe(false);
    expect(getActiveDebuggedTabs()).not.toContain(77);
    expect(adapter.detach).toHaveBeenCalledWith(77);
    expect(adapter.detach).toHaveBeenCalledTimes(1);
  });

  it('throws recoverable DEBUGGER_PERMISSION_DENIED when adapter reports unavailable', async () => {
    const adapter = createMockAdapter({
      isAvailable: vi.fn(async () => false),
    });
    const session = new CdpEmulationSession(12, adapter);

    await expect(session.attach()).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof CdpUnavailableError &&
        err.code === 'DEBUGGER_PERMISSION_DENIED' &&
        err.recoverable === true,
    );
    expect(adapter.attach).not.toHaveBeenCalled();
  });

  it('makes concurrent and repeated detach() calls idempotent', async () => {
    const adapter = createMockAdapter();
    const session = new CdpEmulationSession(88, adapter);
    await session.attach();

    await Promise.all([session.detach(), session.detach()]);
    await session.detach();

    expect(adapter.detach).toHaveBeenCalledTimes(1);
  });

  it('detaches orphaned sessions cleanly via registry helpers', async () => {
    const adapter = createMockAdapter();
    const s1 = new CdpEmulationSession(101, adapter);
    const s2 = new CdpEmulationSession(102, adapter);
    await s1.attach();
    await s2.attach();

    expect(await detachOrphanSession(101)).toBe(true);
    expect(await detachOrphanSession(101)).toBe(false);
    expect(await detachAllOrphanSessions()).toBe(1);
    expect(getActiveDebuggedTabs()).toHaveLength(0);
  });

  it('rejects commands issued before attach()', async () => {
    const adapter = createMockAdapter();
    const session = new CdpEmulationSession(5, adapter);
    await expect(session.captureScreenshot()).rejects.toThrow(/not attached/i);
  });

  it('clears state and invokes onExternalDetach when Chrome detaches externally', async () => {
    let detachListener: ((source: chrome.debugger.Debuggee, reason: string) => void) | undefined;
    const origChrome = (globalThis as { chrome?: unknown }).chrome;
    const removeListener = vi.fn();
    (globalThis as { chrome?: unknown }).chrome = {
      debugger: {
        onDetach: {
          addListener: (fn: (source: chrome.debugger.Debuggee, reason: string) => void) => {
            detachListener = fn;
          },
          removeListener,
        },
      },
    };
    try {
      const adapter = createMockAdapter();
      const onExternalDetach = vi.fn();
      const session = new CdpEmulationSession(55, adapter, { onExternalDetach });
      await session.attach();
      expect(session.isAttached).toBe(true);
      expect(getActiveDebuggedTabs()).toContain(55);

      detachListener?.({ tabId: 55 }, 'canceled_by_user');
      expect(session.isAttached).toBe(false);
      expect(getActiveDebuggedTabs()).not.toContain(55);
      expect(onExternalDetach).toHaveBeenCalledWith('canceled_by_user');
      expect(removeListener).toHaveBeenCalledTimes(1);
    } finally {
      (globalThis as { chrome?: unknown }).chrome = origChrome;
    }
  });
});
