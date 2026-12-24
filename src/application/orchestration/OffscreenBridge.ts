import { chromeOffscreenAdapter } from '@/platform/chrome';

export const OFFSCREEN_DOCUMENT_PATH = 'offscreen.html';

export interface OffscreenBridgeOptions {
  documentPath?: string;
  justification?: string;
  reasons?: chrome.offscreen.Reason[];
  adapter?: {
    hasDocument(documentUrl?: string): Promise<boolean>;
    createDocument(params: {
      url: string;
      reasons: chrome.offscreen.Reason[];
      justification: string;
    }): Promise<void>;
    closeDocument(): Promise<void>;
  };
  getUrl?: (path: string) => string;
}

/**
 * Single-instance guard around chrome.offscreen.createDocument/closeDocument.
 * Prevents concurrent duplicate creation races and tracks active users safely.
 */
export class OffscreenBridge {
  private readonly documentPath: string;
  private readonly justification: string;
  private readonly reasons: chrome.offscreen.Reason[];
  private readonly adapter: NonNullable<OffscreenBridgeOptions['adapter']>;
  private readonly getUrl: (path: string) => string;
  private creatingPromise: Promise<void> | null = null;
  private activeLeases = 0;

  constructor(options: OffscreenBridgeOptions = {}) {
    this.documentPath = options.documentPath ?? OFFSCREEN_DOCUMENT_PATH;
    this.justification =
      options.justification ??
      'Process screenshot raster crop, stitch, sanitization, thumbnail, and pixel-diff tasks locally in MV3.';
    this.reasons = options.reasons ?? (['BLOBS', 'CLIPBOARD'] as chrome.offscreen.Reason[]);
    this.adapter = options.adapter ?? chromeOffscreenAdapter;
    this.getUrl =
      options.getUrl ??
      ((path: string) =>
        typeof chrome !== 'undefined' && chrome.runtime?.getURL
          ? chrome.runtime.getURL(path)
          : path);
  }

  async ensureOpen(): Promise<void> {
    if (this.creatingPromise) {
      return this.creatingPromise;
    }
    const targetUrl = this.getUrl(this.documentPath);

    this.creatingPromise = (async () => {
      try {
        const exists = await this.adapter.hasDocument(targetUrl);
        if (exists) return;
        await this.adapter.createDocument({
          url: this.documentPath,
          reasons: this.reasons,
          justification: this.justification,
        });
      } catch (err) {
        // Another context may have raced and opened the single offscreen doc.
        const nowExists = await this.adapter.hasDocument(targetUrl);
        if (!nowExists) throw err;
      } finally {
        this.creatingPromise = null;
      }
    })();

    return this.creatingPromise;
  }

  async withDocument<T>(
    fn: () => Promise<T>,
    options: { closeWhenIdle?: boolean } = {},
  ): Promise<T> {
    this.activeLeases += 1;
    try {
      await this.ensureOpen();
      return await fn();
    } finally {
      this.activeLeases = Math.max(0, this.activeLeases - 1);
      if (options.closeWhenIdle && this.activeLeases === 0) {
        await this.closeIfIdle();
      }
    }
  }

  async closeIfIdle(): Promise<boolean> {
    if (this.activeLeases > 0) return false;
    if (this.creatingPromise) {
      await this.creatingPromise.catch(() => undefined);
    }
    const targetUrl = this.getUrl(this.documentPath);
    const exists = await this.adapter.hasDocument(targetUrl);
    if (!exists) return false;
    try {
      await this.adapter.closeDocument();
      return true;
    } catch {
      return false;
    }
  }

  getActiveLeaseCount(): number {
    return this.activeLeases;
  }
}
