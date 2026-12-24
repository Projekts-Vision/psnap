import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  blobToDataUrl,
  CONTENT_SCRIPT_FILE,
  createMv3BrowserCaptureAdapter,
  createMv3CaptureEngine,
  createMv3ContentPageAdapter,
  ensureContentScriptReady,
  saveCaptureRecordToLibrary,
} from '@/application/orchestration/captureAdapters';
import { CaptureRateLimiter } from '@/application/orchestration/rateLimiter';
import { resetDatabaseForTests } from '@/storage/database';
import { AssetRepository, CaptureRepository, ThumbnailRepository } from '@/storage/repositories';

describe('application/orchestration/captureAdapters', () => {
  const originalChrome = (globalThis as { chrome?: unknown }).chrome;

  afterEach(async () => {
    (globalThis as { chrome?: unknown }).chrome = originalChrome;
    await resetDatabaseForTests();
  });

  it('converts Blob to data URL cleanly via blobToDataUrl()', async () => {
    const raw = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    const blob = new Blob([raw], { type: 'image/png' });
    if (typeof blob.arrayBuffer !== 'function') {
      Object.defineProperty(blob, 'arrayBuffer', {
        value: async () => raw.buffer,
      });
    }
    const dataUrl = await blobToDataUrl(blob);
    expect(dataUrl.startsWith('data:image/png;base64,')).toBe(true);
    expect(dataUrl.length).toBeGreaterThan(24);
  });

  it('injects content script only when ping does not confirm readiness', async () => {
    const executeScript = vi.fn(async () => undefined);
    const sendMessage = vi
      .fn()
      .mockResolvedValueOnce({ ok: false })
      .mockResolvedValueOnce({ ok: true, data: { ready: true } });

    (globalThis as { chrome?: unknown }).chrome = {
      scripting: { executeScript },
      tabs: { sendMessage },
    };

    await ensureContentScriptReady(7);
    expect(executeScript).toHaveBeenCalledWith({
      target: { tabId: 7 },
      files: [CONTENT_SCRIPT_FILE],
    });

    executeScript.mockClear();
    await ensureContentScriptReady(7);
    expect(executeScript).not.toHaveBeenCalled();
  });

  it('forwards MV3 content page adapter calls over validated tab messaging', async () => {
    const sendMessage = vi.fn(async (_tabId: number, env: { type: string; requestId: string }) => {
      if (env.type === 'ping') return { ok: true, data: { ready: true } };
      if (env.type === 'content.saveScrollTree') {
        return { ok: true, requestId: env.requestId, data: { token: 'tok-1' } };
      }
      if (env.type === 'content.applyCleanCapture') {
        return { ok: true, requestId: env.requestId, data: { token: 'clean-1' } };
      }
      if (env.type === 'content.scrollTo') {
        return { ok: true, requestId: env.requestId, data: { x: 0, y: 200 } };
      }
      return { ok: true, requestId: env.requestId, data: { scrollWidth: 800, scrollHeight: 1200 } };
    });

    (globalThis as { chrome?: unknown }).chrome = {
      scripting: { executeScript: vi.fn(async () => undefined) },
      tabs: { sendMessage },
    };

    const adapter = createMv3ContentPageAdapter();
    expect((await adapter.getPageMetrics(3)).scrollWidth).toBe(800);
    await adapter.waitForPageSettle(3, { waitFonts: false });
    expect(await adapter.scrollTo(3, 0, 200)).toEqual({ x: 0, y: 200 });
    expect(
      await adapter.applyCleanCapture(3, { hiddenSelectors: ['.ad'], freezeAnimations: true }),
    ).toBe('clean-1');
    await adapter.setFixedElementsHidden(3, true, '#panel');
    await adapter.hideOverlay(3);
    await adapter.restoreOverlay(3);
    await adapter.restorePage(3, 'clean-1');
    expect(await adapter.saveScrollTree(3)).toBe('tok-1');
    await adapter.restoreScrollTree(3, 'tok-1');
    await adapter.showCountdown?.(3, 500, new AbortController().signal);
    const aborted = new AbortController();
    aborted.abort();
    await adapter.showCountdown?.(3, 500, aborted.signal);
    expect(sendMessage).toHaveBeenCalled();
  });

  it('captures visible tab, persists assets to Dexie, and saves capture records to Library', async () => {
    const captureVisibleTab = vi.fn((_w, _o, cb) => cb('data:image/png;base64,aGVsbG8='));
    (globalThis as { chrome?: unknown }).chrome = {
      runtime: { lastError: undefined },
      tabs: {
        get: vi.fn(async (id: number) => ({
          id,
          windowId: 10,
          url: 'https://example.test/docs',
          title: 'Docs Page',
          width: 1280,
          height: 800,
        })),
        captureVisibleTab,
      },
    };

    const assetsRepo = new AssetRepository();
    const thumbnailsRepo = new ThumbnailRepository();
    const capturesRepo = new CaptureRepository();
    const onAssetPersisted = vi.fn();
    const rateLimiter = new CaptureRateLimiter({
      now: () => 5000,
      sleep: async () => undefined,
    });

    const browser = createMv3BrowserCaptureAdapter({
      rateLimiter,
      assetsRepo,
      thumbnailsRepo,
      onAssetPersisted,
    });

    const info = await browser.getTabInfo(1);
    expect(info.url).toBe('https://example.test/docs');

    const raw = await browser.captureVisibleTab(1, { format: 'png' });
    expect(raw.kind).toBe('dataUrl');
    expect(captureVisibleTab).toHaveBeenCalledTimes(1);

    const { assetId } = await browser.persistAsset({
      captureId: 'cap-100',
      mimeType: 'image/png',
      width: 100,
      height: 80,
      blob: new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/png' }),
      label: 'viewport',
      chunkIndex: 0,
      totalChunks: 1,
    });
    expect(onAssetPersisted).toHaveBeenCalledWith(assetId, expect.any(Blob), undefined);
    expect(await assetsRepo.getAsset(assetId)).toBeDefined();

    await expect(
      browser.persistAsset({
        captureId: 'cap-fail',
        mimeType: 'image/png',
        width: 10,
        height: 10,
      }),
    ).rejects.toThrow(/Unable to convert/);

    const saved = await saveCaptureRecordToLibrary({
      result: {
        captureId: 'cap-100',
        assetIds: [assetId],
        sourceUrl: 'https://example.test/docs',
        sourceTitle: 'Docs Page',
        cssDimensions: { width: 100, height: 80 },
        pixelDimensions: { width: 100, height: 80 },
        devicePixelRatio: 1,
        strategy: 'viewport',
        createdAt: Date.now(),
        durationMs: 12,
        warnings: [],
      },
      mode: 'viewport',
      capturesRepo,
    });
    expect(saved.domain).toBe('example.test');
    expect((await capturesRepo.getCapture('cap-100'))?.primaryAssetId).toBe(assetId);

    await expect(
      saveCaptureRecordToLibrary({
        result: {
          captureId: 'cap-empty',
          assetIds: [],
          cssDimensions: { width: 1, height: 1 },
          pixelDimensions: { width: 1, height: 1 },
          devicePixelRatio: 1,
          strategy: 'viewport',
          createdAt: Date.now(),
          durationMs: 1,
          warnings: [],
        },
        mode: 'viewport',
        capturesRepo,
      }),
    ).rejects.toThrow(/assetId/);

    const engine = createMv3CaptureEngine({ rateLimiter, assetsRepo, thumbnailsRepo });
    expect(engine.getActiveCaptureIds()).toEqual([]);
  });
});
