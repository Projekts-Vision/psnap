import { CaptureEngine, createDefaultStrategyRegistry } from '@/capture/coordinator';
import { CdpEmulationSession, createChromeDebuggerAdapter } from '@/capture/emulation';
import {
  dataUrlToBlob,
  type BrowserCaptureAdapter,
  type CapturedRawFrame,
  type ContentPageAdapter,
  type ContainerInfo,
  type ContainerScrollResult,
  type ElementInfo,
  type PageMetrics,
  type PersistAssetInput,
  type StrategyDependencies,
} from '@/capture/strategies';
import type { CaptureRecord } from '@/domain/assets';
import type { CaptureResult } from '@/domain/capture';
import { sendTabMessage } from '@/messaging/transport';
import { chromeScriptingAdapter, chromeTabsAdapter, type ActiveTabInfo } from '@/platform/chrome';
import { isDebuggerEmulationEnabled } from '@/platform/permissions';
import { generateThumbnailFromBlob } from '@/processing/thumbnails/ThumbnailGenerator';
import { createId, createLogger, extractDomain } from '@/shared';
import { AssetRepository, CaptureRepository, ThumbnailRepository } from '@/storage/repositories';
import type { CaptureRateLimiter } from './rateLimiter';

const logger = createLogger('captureAdapters');
export const CONTENT_SCRIPT_FILE = 'content-scripts/content.js';

export async function ensureContentScriptReady(tabId: number): Promise<void> {
  const alive = await chromeScriptingAdapter.pingContentScript(tabId);
  if (alive) return;
  await chromeScriptingAdapter.executeScriptFiles(tabId, [CONTENT_SCRIPT_FILE]);
}

export async function blobToDataUrl(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return `data:${blob.type || 'image/png'};base64,${btoa(binary)}`;
}

async function rawInputToBlob(input: PersistAssetInput): Promise<Blob> {
  if (input.blob) return input.blob;
  if (input.dataUrl) return dataUrlToBlob(input.dataUrl);
  if (input.rgba && typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(input.width, input.height);
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const clamped = new Uint8ClampedArray(input.rgba.data.length);
      clamped.set(input.rgba.data);
      ctx.putImageData(new ImageData(clamped, input.width, input.height), 0, 0);
      return canvas.convertToBlob({ type: input.mimeType });
    }
  }
  throw new Error('Unable to convert captured frame into a persistable Blob.');
}

async function tryPersistThumbnail(
  assetId: string,
  blob: Blob,
  thumbnailsRepo: ThumbnailRepository,
): Promise<string | undefined> {
  if (typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap !== 'function') {
    return undefined;
  }
  try {
    const thumb = await generateThumbnailFromBlob(blob, {
      maxLongEdge: 400,
      preferredMimeType: 'image/webp',
    });
    const id = createId('thumb');
    await thumbnailsRepo.putThumbnail(
      {
        id,
        assetId,
        mimeType: thumb.mimeType,
        width: thumb.width,
        height: thumb.height,
        byteSize: thumb.byteSize,
        updatedAt: Date.now(),
      },
      thumb.blob,
    );
    return id;
  } catch (err) {
    logger.warn('Thumbnail generation skipped', { assetId, err });
    return undefined;
  }
}

export function createMv3ContentPageAdapter(): ContentPageAdapter {
  const send = async <TRes>(tabId: number, type: string, payload: unknown = {}): Promise<TRes> => {
    await ensureContentScriptReady(tabId);
    return sendTabMessage<unknown, TRes>(tabId, type, payload);
  };

  return {
    getPageMetrics: (tabId) => send<PageMetrics>(tabId, 'content.getPageMetrics'),
    waitForPageSettle: async (tabId, options) => {
      await send(tabId, 'content.waitForPageSettle', options ?? {});
    },
    scrollTo: (tabId, x, y) => send<{ x: number; y: number }>(tabId, 'content.scrollTo', { x, y }),
    getElementInfo: (tabId, selector) =>
      send<ElementInfo | null>(tabId, 'content.getElementInfo', { selector }),
    scrollElementIntoView: (tabId, selector) =>
      send<ElementInfo | null>(tabId, 'content.scrollElementIntoView', { selector }),
    getContainerInfo: (tabId, selector) =>
      send<ContainerInfo | null>(tabId, 'content.getContainerInfo', { selector }),
    scrollContainerTo: (tabId, selector, x, y) =>
      send<ContainerScrollResult>(tabId, 'content.scrollContainerTo', { selector, x, y }),
    applyCleanCapture: async (tabId, options) => {
      const resp = await send<{ token?: string }>(tabId, 'content.applyCleanCapture', options);
      return resp?.token ?? 'default';
    },
    setFixedElementsHidden: async (tabId, hidden, containerSelector) => {
      await send(tabId, 'content.setFixedElementsHidden', { hidden, containerSelector });
    },
    hideOverlay: async (tabId) => {
      await send(tabId, 'content.hideOverlay');
    },
    restoreOverlay: async (tabId) => {
      await send(tabId, 'content.restoreOverlay');
    },
    restorePage: async (tabId, token) => {
      await send(tabId, 'content.restorePage', token ? { token } : {});
    },
    saveScrollTree: async (tabId) => {
      const resp = await send<{ token: string }>(tabId, 'content.saveScrollTree');
      return resp.token;
    },
    restoreScrollTree: async (tabId, token) => {
      await send(tabId, 'content.restoreScrollTree', { token });
    },
    showCountdown: async (tabId, delayMs, signal) => {
      if (signal.aborted) return;
      await send(tabId, 'overlay.countdown', { durationMs: delayMs });
    },
  };
}

export function createMv3BrowserCaptureAdapter(options: {
  rateLimiter: CaptureRateLimiter;
  assetsRepo: AssetRepository;
  thumbnailsRepo: ThumbnailRepository;
  onAssetPersisted?: (assetId: string, blob: Blob, thumbnailId?: string) => void;
}): BrowserCaptureAdapter {
  const resolveTab = async (tabId: number): Promise<ActiveTabInfo> => {
    const tab = await chromeTabsAdapter.getTab(tabId);
    if (!tab) {
      throw new Error(`Tab ${tabId} could not be found.`);
    }
    return tab;
  };

  return {
    async captureVisibleTab(tabId, captureOptions): Promise<CapturedRawFrame> {
      const tab = await resolveTab(tabId);
      const format = captureOptions?.format ?? 'png';
      const dataUrl = await options.rateLimiter.schedule(() =>
        chromeTabsAdapter.captureVisibleTab(tab.windowId, {
          format,
          quality: captureOptions?.quality,
        }),
      );
      return {
        kind: 'dataUrl',
        dataUrl,
        mimeType: format === 'jpeg' ? 'image/jpeg' : 'image/png',
      };
    },

    async getTabInfo(tabId) {
      const tab = await resolveTab(tabId);
      return {
        tabId: tab.id,
        url: tab.url,
        title: tab.title,
        viewport: tab.width && tab.height ? { width: tab.width, height: tab.height } : undefined,
      };
    },

    async persistAsset(input) {
      const blob = await rawInputToBlob(input);
      const assetId = createId('asset');
      const now = Date.now();
      await options.assetsRepo.putAsset(
        {
          id: assetId,
          kind: 'image',
          mimeType: input.mimeType,
          width: Math.max(1, Math.round(input.width)),
          height: Math.max(1, Math.round(input.height)),
          byteSize: blob.size,
          createdAt: now,
          updatedAt: now,
          metadata: {
            captureId: input.captureId,
            ...(input.label ? { label: input.label } : {}),
            ...(input.chunkIndex !== undefined ? { chunkIndex: input.chunkIndex } : {}),
            ...(input.totalChunks !== undefined ? { totalChunks: input.totalChunks } : {}),
          },
        },
        blob,
      );
      const thumbnailId = await tryPersistThumbnail(assetId, blob, options.thumbnailsRepo);
      options.onAssetPersisted?.(assetId, blob, thumbnailId);
      return { assetId };
    },
  };
}

export async function saveCaptureRecordToLibrary(params: {
  result: CaptureResult;
  mode: CaptureRecord['mode'];
  thumbnailId?: string;
  capturesRepo?: CaptureRepository;
}): Promise<CaptureRecord> {
  const capturesRepo = params.capturesRepo ?? new CaptureRepository();
  const primaryAssetId = params.result.assetIds[0];
  if (!primaryAssetId) {
    throw new Error('Cannot save capture record without a persisted assetId.');
  }
  const record: CaptureRecord = {
    id: params.result.captureId,
    title: params.result.sourceTitle?.trim() || `Capture (${params.mode})`,
    sourceUrl: params.result.sourceUrl,
    domain: extractDomain(params.result.sourceUrl),
    mode: params.mode,
    assetIds: [...params.result.assetIds],
    primaryAssetId,
    ...(params.thumbnailId ? { thumbnailId: params.thumbnailId } : {}),
    cssDimensions: params.result.cssDimensions,
    pixelDimensions: params.result.pixelDimensions,
    devicePixelRatio: params.result.devicePixelRatio,
    strategy: params.result.strategy,
    tags: [],
    favorite: false,
    warnings: [...params.result.warnings],
    createdAt: params.result.createdAt,
    updatedAt: Date.now(),
  };
  await capturesRepo.saveCapture(record);
  return record;
}

export function createMv3CaptureEngine(options: {
  rateLimiter: CaptureRateLimiter;
  assetsRepo?: AssetRepository;
  thumbnailsRepo?: ThumbnailRepository;
  onAssetPersisted?: (assetId: string, blob: Blob, thumbnailId?: string) => void;
  onExternalDebuggerDetach?: (tabId: number, reason: string) => void;
}): CaptureEngine {
  const assetsRepo = options.assetsRepo ?? new AssetRepository();
  const thumbnailsRepo = options.thumbnailsRepo ?? new ThumbnailRepository();
  const cdpAdapter = createChromeDebuggerAdapter({ checkOptIn: isDebuggerEmulationEnabled });

  const deps: StrategyDependencies = {
    browser: createMv3BrowserCaptureAdapter({
      rateLimiter: options.rateLimiter,
      assetsRepo,
      thumbnailsRepo,
      onAssetPersisted: options.onAssetPersisted,
    }),
    content: createMv3ContentPageAdapter(),
    cdpSessionFactory: (tabId) =>
      new CdpEmulationSession(tabId, cdpAdapter, {
        onExternalDetach: (reason) => options.onExternalDebuggerDetach?.(tabId, reason),
      }),
    rateLimiter: options.rateLimiter,
  };

  const registry = createDefaultStrategyRegistry(deps);
  return new CaptureEngine({ registry });
}
