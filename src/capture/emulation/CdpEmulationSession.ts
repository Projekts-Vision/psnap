/**
 * CDP Emulation Session (protocol 1.3) for exact CSS viewport rendering.
 * Never fakes raster upscaling as responsive rendering.
 * Guarantees idempotent detach() in finally + process-wide orphan cleanup registry.
 */

import { isDebuggerEmulationEnabled } from '@/platform/permissions';

export const CDP_PROTOCOL_VERSION = '1.3';

export interface DeviceMetricsConfig {
  readonly width: number;
  readonly height: number;
  readonly deviceScaleFactor: number;
  readonly mobile?: boolean;
  readonly orientation?: 'portraitPrimary' | 'landscapePrimary';
  readonly touchEnabled?: boolean;
}

export interface CdpScreenshotClip {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly scale?: number;
}

export interface CdpScreenshotOptions {
  readonly format?: 'png' | 'jpeg' | 'webp';
  readonly quality?: number;
  readonly captureBeyondViewport?: boolean;
  readonly fromSurface?: boolean;
  readonly clip?: CdpScreenshotClip;
}

export interface CdpScreenshotResponse {
  readonly data: string; // base64 encoded image bytes
}

export interface CdpLayoutMetrics {
  readonly contentSize: { readonly width: number; readonly height: number };
  readonly visualViewport: {
    readonly clientWidth: number;
    readonly clientHeight: number;
    readonly scale: number;
  };
}

export interface CdpDebuggerAdapter {
  isAvailable(): Promise<boolean>;
  attach(tabId: number, protocolVersion: string): Promise<void>;
  detach(tabId: number): Promise<void>;
  sendCommand<TResult = unknown>(
    tabId: number,
    method: string,
    params?: Record<string, unknown>,
  ): Promise<TResult>;
}

/**
 * Orphan debugger session registry so background startup / tab-close hooks
 * can safely detach any stranded sessions.
 */
const activeAttachedTabs = new Map<number, CdpDebuggerAdapter>();

export function getActiveDebuggedTabs(): readonly number[] {
  return Array.from(activeAttachedTabs.keys());
}

export async function detachOrphanSession(tabId: number): Promise<boolean> {
  const adapter = activeAttachedTabs.get(tabId);
  if (!adapter) return false;
  activeAttachedTabs.delete(tabId);
  try {
    await adapter.detach(tabId);
    return true;
  } catch {
    // Tab may already be closed or detached by Chrome.
    return false;
  }
}

export async function detachAllOrphanSessions(): Promise<number> {
  const tabIds = Array.from(activeAttachedTabs.keys());
  let detached = 0;
  for (const tabId of tabIds) {
    if (await detachOrphanSession(tabId)) {
      detached++;
    }
  }
  return detached;
}

export interface ChromeDebuggerAdapterOptions {
  /** Optional opt-in predicate overriding the default persisted preference check. */
  readonly checkOptIn?: () => Promise<boolean>;
}

/**
 * Default Chrome Extension debugger adapter using `chrome.debugger`.
 * Honors the user's in-app CDP opt-in toggle so the static MV3 `debugger` permission
 * never attaches silently.
 */
export function createChromeDebuggerAdapter(
  options: ChromeDebuggerAdapterOptions = {},
): CdpDebuggerAdapter {
  const checkOptIn = options.checkOptIn ?? isDebuggerEmulationEnabled;
  return {
    async isAvailable(): Promise<boolean> {
      if (typeof chrome === 'undefined' || !chrome.debugger) {
        return false;
      }
      const optedIn = await checkOptIn().catch(() => false);
      if (!optedIn) {
        return false;
      }
      if (chrome.permissions?.contains) {
        return chrome.permissions.contains({ permissions: ['debugger'] });
      }
      return true;
    },

    async attach(tabId: number, protocolVersion: string): Promise<void> {
      if (typeof chrome === 'undefined' || !chrome.debugger) {
        throw new CdpUnavailableError('chrome.debugger API is unavailable.');
      }
      await chrome.debugger.attach({ tabId }, protocolVersion);
    },

    async detach(tabId: number): Promise<void> {
      if (typeof chrome === 'undefined' || !chrome.debugger) {
        return;
      }
      await chrome.debugger.detach({ tabId });
    },

    async sendCommand<TResult = unknown>(
      tabId: number,
      method: string,
      params?: Record<string, unknown>,
    ): Promise<TResult> {
      if (typeof chrome === 'undefined' || !chrome.debugger) {
        throw new CdpUnavailableError('chrome.debugger API is unavailable.');
      }
      const result = await chrome.debugger.sendCommand({ tabId }, method, params);
      return result as TResult;
    },
  };
}

export class CdpUnavailableError extends Error {
  readonly code: 'DEBUGGER_UNAVAILABLE' | 'DEBUGGER_PERMISSION_DENIED' | 'DEBUGGER_ATTACH_FAILED';
  readonly recoverable = true;

  constructor(
    message: string,
    code:
      | 'DEBUGGER_UNAVAILABLE'
      | 'DEBUGGER_PERMISSION_DENIED'
      | 'DEBUGGER_ATTACH_FAILED' = 'DEBUGGER_UNAVAILABLE',
  ) {
    super(message);
    this.name = 'CdpUnavailableError';
    this.code = code;
  }
}

export interface CdpSessionResult<T> {
  readonly ok: boolean;
  readonly value?: T;
  readonly error?: {
    readonly code: string;
    readonly message: string;
    readonly recoverable: boolean;
  };
}

export interface CdpEmulationSessionOptions {
  readonly onExternalDetach?: (reason: string) => void;
}

/**
 * Manages a single tab's CDP emulation session with idempotent attach/detach.
 */
export class CdpEmulationSession {
  private readonly tabId: number;
  private readonly adapter: CdpDebuggerAdapter;
  private readonly onExternalDetach?: (reason: string) => void;
  private attached = false;
  private metricsApplied = false;
  private touchApplied = false;
  private detachPromise: Promise<void> | null = null;
  private externalDetachListener:
    ((source: chrome.debugger.Debuggee, reason: string) => void) | null = null;

  constructor(
    tabId: number,
    adapter: CdpDebuggerAdapter = createChromeDebuggerAdapter(),
    options: CdpEmulationSessionOptions = {},
  ) {
    this.tabId = tabId;
    this.adapter = adapter;
    this.onExternalDetach = options.onExternalDetach;
  }

  private subscribeOnDetach(): void {
    if (
      this.externalDetachListener ||
      typeof chrome === 'undefined' ||
      !chrome.debugger?.onDetach?.addListener
    ) {
      return;
    }
    const listener = (source: chrome.debugger.Debuggee, reason: string) => {
      if (source.tabId !== this.tabId) return;
      this.attached = false;
      this.metricsApplied = false;
      this.touchApplied = false;
      activeAttachedTabs.delete(this.tabId);
      this.unsubscribeOnDetach();
      this.onExternalDetach?.(reason);
    };
    this.externalDetachListener = listener;
    chrome.debugger.onDetach.addListener(listener);
  }

  private unsubscribeOnDetach(): void {
    if (!this.externalDetachListener) return;
    if (typeof chrome !== 'undefined' && chrome.debugger?.onDetach?.removeListener) {
      chrome.debugger.onDetach.removeListener(this.externalDetachListener);
    }
    this.externalDetachListener = null;
  }

  get isAttached(): boolean {
    return this.attached;
  }

  async attach(): Promise<void> {
    if (this.attached) return;

    const available = await this.adapter.isAvailable();
    if (!available) {
      throw new CdpUnavailableError(
        'Optional debugger permission is not granted or unavailable. Exact CSS viewport emulation requires debugger access.',
        'DEBUGGER_PERMISSION_DENIED',
      );
    }

    try {
      await this.adapter.attach(this.tabId, CDP_PROTOCOL_VERSION);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new CdpUnavailableError(
        `Failed to attach debugger to tab ${this.tabId}: ${msg}`,
        'DEBUGGER_ATTACH_FAILED',
      );
    }

    this.attached = true;
    activeAttachedTabs.set(this.tabId, this.adapter);
    this.subscribeOnDetach();
  }

  async setDeviceMetrics(config: DeviceMetricsConfig): Promise<void> {
    this.assertAttached();

    const width = Math.max(1, Math.round(config.width));
    const height = Math.max(1, Math.round(config.height));
    const dpr =
      Number.isFinite(config.deviceScaleFactor) && config.deviceScaleFactor > 0
        ? config.deviceScaleFactor
        : 1;
    const isPortrait = config.orientation
      ? config.orientation === 'portraitPrimary'
      : height >= width;
    const mobile = Boolean(config.mobile);

    await this.adapter.sendCommand(this.tabId, 'Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: dpr,
      mobile,
      screenWidth: width,
      screenHeight: height,
      screenOrientation: isPortrait
        ? { type: 'portraitPrimary', angle: 0 }
        : { type: 'landscapePrimary', angle: 90 },
    });
    this.metricsApplied = true;

    if (config.touchEnabled || mobile) {
      await this.adapter.sendCommand(this.tabId, 'Emulation.setTouchEmulationEnabled', {
        enabled: true,
        maxTouchPoints: 5,
      });
      this.touchApplied = true;
    } else if (this.touchApplied) {
      await this.adapter.sendCommand(this.tabId, 'Emulation.setTouchEmulationEnabled', {
        enabled: false,
      });
      this.touchApplied = false;
    }
  }

  async getLayoutMetrics(): Promise<CdpLayoutMetrics> {
    this.assertAttached();
    const raw = await this.adapter.sendCommand<{
      cssContentSize?: { width: number; height: number };
      contentSize?: { width: number; height: number };
      cssVisualViewport?: { clientWidth: number; clientHeight: number; scale: number };
      visualViewport?: { clientWidth: number; clientHeight: number; scale: number };
    }>(this.tabId, 'Page.getLayoutMetrics');

    const content = raw.cssContentSize ?? raw.contentSize ?? { width: 1, height: 1 };
    const viewport = raw.cssVisualViewport ??
      raw.visualViewport ?? {
        clientWidth: content.width,
        clientHeight: content.height,
        scale: 1,
      };
    return {
      contentSize: { width: content.width, height: content.height },
      visualViewport: {
        clientWidth: viewport.clientWidth,
        clientHeight: viewport.clientHeight,
        scale: viewport.scale,
      },
    };
  }

  async captureScreenshot(options: CdpScreenshotOptions = {}): Promise<CdpScreenshotResponse> {
    this.assertAttached();
    const format = options.format ?? 'png';
    const params: Record<string, unknown> = {
      format,
      fromSurface: options.fromSurface ?? true,
      captureBeyondViewport: options.captureBeyondViewport ?? false,
    };
    if (format !== 'png' && options.quality !== undefined) {
      params.quality = Math.max(0, Math.min(100, Math.round(options.quality)));
    }
    if (options.clip) {
      params.clip = {
        x: Math.max(0, options.clip.x),
        y: Math.max(0, options.clip.y),
        width: Math.max(1, options.clip.width),
        height: Math.max(1, options.clip.height),
        scale: options.clip.scale ?? 1,
      };
    }

    return this.adapter.sendCommand<CdpScreenshotResponse>(
      this.tabId,
      'Page.captureScreenshot',
      params,
    );
  }

  async clearDeviceMetrics(): Promise<void> {
    if (!this.attached) return;
    if (this.touchApplied) {
      try {
        await this.adapter.sendCommand(this.tabId, 'Emulation.setTouchEmulationEnabled', {
          enabled: false,
        });
      } catch {
        // Best-effort restore before detach.
      }
      this.touchApplied = false;
    }
    if (this.metricsApplied) {
      try {
        await this.adapter.sendCommand(this.tabId, 'Emulation.clearDeviceMetricsOverride');
      } catch {
        // Best-effort restore before detach.
      }
      this.metricsApplied = false;
    }
  }

  /**
   * Idempotent detach: safe to call multiple times or concurrently.
   */
  async detach(): Promise<void> {
    if (this.detachPromise) {
      return this.detachPromise;
    }
    if (!this.attached) {
      this.unsubscribeOnDetach();
      activeAttachedTabs.delete(this.tabId);
      return;
    }

    this.detachPromise = (async () => {
      try {
        await this.clearDeviceMetrics();
      } finally {
        this.attached = false;
        this.unsubscribeOnDetach();
        activeAttachedTabs.delete(this.tabId);
        try {
          await this.adapter.detach(this.tabId);
        } catch {
          // Tab closed or already detached externally.
        } finally {
          this.detachPromise = null;
        }
      }
    })();

    return this.detachPromise;
  }

  /**
   * Runs an async callback inside a guaranteed attach -> work -> detach lifecycle.
   */
  async run<T>(fn: (session: this) => Promise<T>): Promise<T> {
    await this.attach();
    try {
      return await fn(this);
    } finally {
      await this.detach();
    }
  }

  private assertAttached(): void {
    if (!this.attached) {
      throw new Error('CdpEmulationSession is not attached.');
    }
  }
}
