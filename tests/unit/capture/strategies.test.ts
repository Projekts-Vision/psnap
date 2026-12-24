import { describe, expect, it, vi } from 'vitest';
import {
  ContainerCaptureStrategy,
  CustomViewportStrategy,
  ElementCaptureStrategy,
  FullPageCaptureStrategy,
  MultiRegionCaptureStrategy,
  RegionCaptureStrategy,
  ResponsiveCaptureStrategy,
  ViewportCaptureStrategy,
  type ElementInfo,
  type EngineCaptureContext,
  type StrategyDependencies,
} from '@/capture/strategies';
import { CdpEmulationSession, type CdpDebuggerAdapter } from '@/capture/emulation';
import { PSNAP_ERROR_CODES, PSnapError } from '@/shared';

function solidRgba(width: number, height: number, r = 20, g = 40, b = 80) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = 255;
  }
  return { width, height, data };
}

function createMockContext(signal = new AbortController().signal) {
  const cleanups: Array<() => Promise<void> | void> = [];
  const warnings: Array<{ code: string; message: string; recoverable: boolean }> = [];
  const progress: Array<{ status: string; phase: string; percent: number }> = [];
  const ctx: EngineCaptureContext = {
    jobId: 'job-test-1',
    signal,
    registerCleanup: (fn) => cleanups.push(fn),
    emitWarning: (w) => warnings.push(w),
    reportProgress: (p) => progress.push(p),
    getTabInfo: vi.fn(async (tabId: number) => ({
      tabId,
      url: 'https://example.test/page',
      title: 'Example Fixture',
      viewport: { width: 800, height: 600 },
      devicePixelRatio: 1,
    })),
    now: () => Date.now(),
  };
  const runCleanups = async () => {
    for (const fn of [...cleanups].reverse()) {
      await fn();
    }
  };
  return { ctx, cleanups, warnings, progress, runCleanups };
}

function createMockDeps(overrides: Partial<StrategyDependencies> = {}) {
  let assetSeq = 0;
  const persisted: Array<{ width: number; height: number; mimeType: string; label?: string }> = [];
  const browser = {
    captureVisibleTab: vi.fn(async () => ({
      kind: 'rgba' as const,
      buffer: solidRgba(800, 600),
      width: 800,
      height: 600,
    })),
    getTabInfo: vi.fn(async (tabId: number) => ({
      tabId,
      url: 'https://example.test/page',
      title: 'Example Fixture',
      viewport: { width: 800, height: 600 },
      devicePixelRatio: 1,
    })),
    persistAsset: vi.fn(async (input) => {
      assetSeq += 1;
      persisted.push({
        width: input.width,
        height: input.height,
        mimeType: input.mimeType,
        label: input.label,
      });
      return { assetId: `asset-${assetSeq}` };
    }),
  };

  const content = {
    getPageMetrics: vi.fn(async () => ({
      scrollWidth: 800,
      scrollHeight: 1500,
      viewportWidth: 800,
      viewportHeight: 600,
      scrollX: 0,
      scrollY: 120,
      devicePixelRatio: 1,
      stickyHeaderHeight: 60,
      hasFixedElements: true,
      url: 'https://example.test/page',
      title: 'Example Fixture',
    })),
    waitForPageSettle: vi.fn(async () => undefined),
    scrollTo: vi.fn(async (_tabId: number, x: number, y: number) => ({ x, y })),
    getElementInfo: vi.fn(async (): Promise<ElementInfo | null> => ({
      selector: '#card',
      tagName: 'DIV',
      rect: { x: 100, y: 100, width: 300, height: 200 },
      documentRect: { x: 100, y: 220, width: 300, height: 200 },
      isCrossOriginIframe: false,
      hasTransform: false,
      isClipped: false,
    })),
    scrollElementIntoView: vi.fn(async (): Promise<ElementInfo | null> => ({
      selector: '#card',
      tagName: 'DIV',
      rect: { x: 100, y: 100, width: 300, height: 200 },
      documentRect: { x: 100, y: 220, width: 300, height: 200 },
      isCrossOriginIframe: false,
      hasTransform: false,
      isClipped: false,
    })),
    getContainerInfo: vi.fn(async () => ({
      selector: '#panel',
      viewportRect: { x: 20, y: 20, width: 400, height: 300 },
      scrollWidth: 400,
      scrollHeight: 900,
      clientWidth: 400,
      clientHeight: 300,
      scrollLeft: 0,
      scrollTop: 50,
      stickyHeaderHeight: 40,
      hasNestedScroll: true,
      isVirtualized: false,
      devicePixelRatio: 1,
    })),
    scrollContainerTo: vi.fn(async (_t: number, _s: string | undefined, x: number, y: number) => ({
      x,
      y,
      scrollWidth: 400,
      scrollHeight: 900,
      changed: true,
    })),
    applyCleanCapture: vi.fn(async () => 'clean-token'),
    setFixedElementsHidden: vi.fn(async () => undefined),
    hideOverlay: vi.fn(async () => undefined),
    restoreOverlay: vi.fn(async () => undefined),
    restorePage: vi.fn(async () => undefined),
    saveScrollTree: vi.fn(async () => 'scroll-token'),
    restoreScrollTree: vi.fn(async () => undefined),
  };

  let tick = 1000;
  const deps: StrategyDependencies = {
    browser,
    content,
    now: () => (tick += 600),
    sleep: async () => undefined,
    minCaptureIntervalMs: 0,
    ...overrides,
  };

  return { deps, browser, content, persisted };
}

function createFakeCdpAdapter(available = true) {
  const detach = vi.fn(async () => undefined);
  const adapter: CdpDebuggerAdapter = {
    isAvailable: vi.fn(async () => available),
    attach: vi.fn(async () => undefined),
    detach,
    sendCommand: vi.fn(async (_tabId, method) => {
      if (method === 'Page.captureScreenshot') return { data: 'iVBORw0KGgo=' } as never;
      if (method === 'Page.getLayoutMetrics') {
        return {
          cssContentSize: { width: 1440, height: 1800 },
          cssVisualViewport: { clientWidth: 1440, clientHeight: 900, scale: 1 },
        } as never;
      }
      return {} as never;
    }),
  };
  return { adapter, detach };
}

describe('All 8 capture strategies', () => {
  it('1. ViewportCaptureStrategy captures visible frame and restores overlay/clean-capture', async () => {
    const { deps, content } = createMockDeps();
    const { ctx, runCleanups } = createMockContext();
    const strategy = new ViewportCaptureStrategy(deps);

    const req = {
      id: 'c-vp',
      tabId: 1,
      mode: 'viewport' as const,
      destination: 'studio' as const,
      cleanCapture: { hiddenSelectors: ['.banner'], freezeAnimations: true },
    };
    expect(await strategy.supports(req)).toBe(true);
    const res = await strategy.capture(req, ctx, ctx.signal);
    await runCleanups();

    expect(res.strategy).toBe('viewport');
    expect(res.assetIds).toHaveLength(1);
    expect(res.pixelDimensions).toEqual({ width: 800, height: 600 });
    expect(content.hideOverlay).toHaveBeenCalled();
    expect(content.restoreOverlay).toHaveBeenCalled();
    expect(content.applyCleanCapture).toHaveBeenCalledTimes(1);
    expect(content.restorePage).toHaveBeenCalledWith(1, 'clean-token');
  });

  it('2. RegionCaptureStrategy crops exact region bounds', async () => {
    const { deps } = createMockDeps();
    const { ctx, runCleanups } = createMockContext();
    const strategy = new RegionCaptureStrategy(deps);

    const req = {
      id: 'c-reg',
      tabId: 1,
      mode: 'region' as const,
      region: { x: 50, y: 60, width: 200, height: 120 },
      destination: 'library' as const,
    };
    expect(await strategy.supports(req)).toBe(true);
    const res = await strategy.capture(req, ctx, ctx.signal);
    await runCleanups();

    expect(res.cssDimensions).toEqual({ width: 200, height: 120 });
    expect(res.pixelDimensions).toEqual({ width: 200, height: 120 });
    expect(res.assetIds).toHaveLength(1);
  });

  it('3. ElementCaptureStrategy warns & falls back cleanly on cross-origin iframes', async () => {
    const { deps, content } = createMockDeps();
    content.scrollElementIntoView.mockResolvedValueOnce({
      selector: '#opaque-frame',
      tagName: 'IFRAME',
      rect: { x: 10, y: 10, width: 320, height: 240 },
      documentRect: { x: 10, y: 10, width: 320, height: 240 },
      isCrossOriginIframe: true,
      hasTransform: false,
      isClipped: false,
    });
    const { ctx, runCleanups } = createMockContext();
    const strategy = new ElementCaptureStrategy(deps);

    const res = await strategy.capture(
      {
        id: 'c-el',
        tabId: 1,
        mode: 'element',
        elementSelector: '#opaque-frame',
        destination: 'studio',
      },
      ctx,
      ctx.signal,
    );
    await runCleanups();

    expect(res.strategy).toBe('element');
    expect(res.warnings.length).toBeGreaterThan(0);
    expect(res.warnings.some((w) => /iframe|cross-origin/i.test(w.message))).toBe(true);
    expect(content.restoreScrollTree).toHaveBeenCalled();
  });

  it('4. FullPageCaptureStrategy suppresses sticky headers after row 0 and restores scroll/styles', async () => {
    const { deps, content } = createMockDeps();
    const { ctx, runCleanups } = createMockContext();
    const strategy = new FullPageCaptureStrategy(deps);

    const res = await strategy.capture(
      { id: 'c-fp', tabId: 1, mode: 'full-page', destination: 'studio' },
      ctx,
      ctx.signal,
    );
    await runCleanups();

    expect(res.strategy).toBe('full-page');
    expect(res.pixelDimensions).toEqual({ width: 800, height: 1500 });
    expect(content.setFixedElementsHidden).toHaveBeenCalledWith(1, true);
    expect(content.setFixedElementsHidden).toHaveBeenCalledWith(1, false);
    expect(content.restoreScrollTree).toHaveBeenCalled();
    expect(res.warnings.some((w) => /fixed|sticky/i.test(w.message))).toBe(true);
  });

  it('5. ContainerCaptureStrategy handles nested scroll, sticky headers, and infinite-scroll caps', async () => {
    const { deps, content } = createMockDeps({
      maxContainerHeightCssPx: 600,
      maxContainerSteps: 5,
    });
    content.getContainerInfo.mockResolvedValueOnce({
      selector: '#virtual-list',
      viewportRect: { x: 0, y: 0, width: 400, height: 300 },
      scrollWidth: 400,
      scrollHeight: 9600,
      clientWidth: 400,
      clientHeight: 300,
      scrollLeft: 0,
      scrollTop: 0,
      stickyHeaderHeight: 40,
      hasNestedScroll: true,
      isVirtualized: true,
      devicePixelRatio: 1,
    });
    const { ctx, runCleanups } = createMockContext();
    const strategy = new ContainerCaptureStrategy(deps);

    const res = await strategy.capture(
      {
        id: 'c-cnt',
        tabId: 1,
        mode: 'container',
        container: { selector: '#virtual-list' },
        destination: 'studio',
      },
      ctx,
      ctx.signal,
    );
    await runCleanups();

    expect(res.strategy).toBe('container');
    expect(res.warnings.some((w) => w.code === 'VIRTUALIZED_CONTAINER')).toBe(true);
    expect(content.restoreScrollTree).toHaveBeenCalled();
  });

  it('6. CustomViewportStrategy detaches CDP on success and surfaces recoverable error on permission denial', async () => {
    const okCdp = createFakeCdpAdapter(true);
    const { deps } = createMockDeps({
      cdpSessionFactory: (tabId) => new CdpEmulationSession(tabId, okCdp.adapter),
    });
    const { ctx, runCleanups } = createMockContext();
    const strategy = new CustomViewportStrategy(deps);

    const res = await strategy.capture(
      {
        id: 'c-cv',
        tabId: 1,
        mode: 'custom-viewport',
        viewport: { width: 1440, height: 900 },
        deviceScaleFactor: 2,
        destination: 'studio',
      },
      ctx,
      ctx.signal,
    );
    await runCleanups();

    expect(res.cssDimensions).toEqual({ width: 1440, height: 900 });
    expect(res.pixelDimensions).toEqual({ width: 2880, height: 1800 });
    expect(okCdp.detach).toHaveBeenCalledTimes(1);

    const deniedCdp = createFakeCdpAdapter(false);
    const deniedDeps = createMockDeps({
      cdpSessionFactory: (tabId) => new CdpEmulationSession(tabId, deniedCdp.adapter),
    });
    const deniedStrategy = new CustomViewportStrategy(deniedDeps.deps);

    await expect(
      deniedStrategy.capture(
        {
          id: 'c-cv-denied',
          tabId: 1,
          mode: 'custom-viewport',
          viewport: { width: 390, height: 844 },
          destination: 'studio',
        },
        ctx,
        ctx.signal,
      ),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof PSnapError &&
        err.code === PSNAP_ERROR_CODES.PERMISSION_DENIED &&
        err.recoverable === true,
    );
  });

  it('7. MultiRegionCaptureStrategy captures multiple regions into separate assets', async () => {
    const { deps } = createMockDeps();
    const { ctx, runCleanups } = createMockContext();
    const strategy = new MultiRegionCaptureStrategy(deps);

    const res = await strategy.capture(
      {
        id: 'c-mr',
        tabId: 1,
        mode: 'multi-region',
        regions: [
          { x: 0, y: 0, width: 150, height: 100 },
          { x: 200, y: 100, width: 180, height: 120 },
        ],
        destination: 'studio',
      },
      ctx,
      ctx.signal,
    );
    await runCleanups();

    expect(res.strategy).toBe('multi-region');
    expect(res.assetIds).toHaveLength(2);
    expect(res.regionsCount).toBe(2);
  });

  it('8. ResponsiveCaptureStrategy captures multiple viewports and detaches CDP', async () => {
    const cdp = createFakeCdpAdapter(true);
    const { deps } = createMockDeps({
      cdpSessionFactory: (tabId) => new CdpEmulationSession(tabId, cdp.adapter),
    });
    const { ctx, runCleanups } = createMockContext();
    const strategy = new ResponsiveCaptureStrategy(deps);

    const res = await strategy.capture(
      {
        id: 'c-resp',
        tabId: 1,
        mode: 'responsive',
        responsiveTargets: [
          { id: 'desktop', label: 'Desktop', width: 1440, height: 900, deviceScaleFactor: 2 },
          {
            id: 'mobile',
            label: 'Mobile',
            width: 390,
            height: 844,
            deviceScaleFactor: 2,
            mobile: true,
          },
        ],
        destination: 'studio',
      },
      ctx,
      ctx.signal,
    );
    await runCleanups();

    expect(res.strategy).toBe('responsive');
    expect(res.assetIds).toHaveLength(2);
    expect(res.warnings.length).toBeGreaterThan(0);
    expect(cdp.detach).toHaveBeenCalledTimes(1);

    // Graceful fallback (never fake upscaling) when CDP opt-in is off/denied
    const deniedCdp = createFakeCdpAdapter(false);
    const deniedDeps = createMockDeps({
      cdpSessionFactory: (tabId) => new CdpEmulationSession(tabId, deniedCdp.adapter),
    });
    const fallbackRes = await new ResponsiveCaptureStrategy(deniedDeps.deps).capture(
      {
        id: 'c-resp-fallback',
        tabId: 1,
        mode: 'responsive',
        responsiveTargets: [
          { id: 'mobile', label: 'Mobile', width: 390, height: 844, deviceScaleFactor: 2 },
        ],
        destination: 'studio',
      },
      ctx,
      ctx.signal,
    );
    expect(fallbackRes.assetIds).toHaveLength(1);
    expect(fallbackRes.warnings.some((w) => w.code === 'FALLBACK_USED')).toBe(true);
  });

  it('9. ElementCaptureStrategy covers fallback, transform/clip warnings, and error guards', async () => {
    const { deps, content } = createMockDeps();
    const { ctx, runCleanups } = createMockContext();
    const strategy = new ElementCaptureStrategy(deps);

    // No selector, no fallback region -> VALIDATION_FAILED
    expect(
      await strategy.supports({ id: 'e0', tabId: 1, mode: 'element', destination: 'studio' }),
    ).toBe(false);
    await expect(
      strategy.capture(
        { id: 'e0', tabId: 1, mode: 'element', destination: 'studio' },
        ctx,
        ctx.signal,
      ),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof PSnapError && err.code === PSNAP_ERROR_CODES.VALIDATION_FAILED,
    );

    // No selector, with fallback region -> delegates to RegionCaptureStrategy
    const noSelRes = await strategy.capture(
      {
        id: 'e1',
        tabId: 1,
        mode: 'element',
        region: { x: 10, y: 20, width: 120, height: 80 },
        destination: 'studio',
      },
      ctx,
      ctx.signal,
    );
    expect(noSelRes.strategy).toBe('element');
    expect(noSelRes.cssDimensions).toEqual({ width: 120, height: 80 });

    // Element not found + fallback region -> FALLBACK_USED warning
    content.scrollElementIntoView.mockResolvedValueOnce(null);
    content.getElementInfo.mockResolvedValueOnce(null);
    const fallbackRes = await strategy.capture(
      {
        id: 'e2',
        tabId: 1,
        mode: 'element',
        elementSelector: '#missing-with-region',
        region: { x: 5, y: 5, width: 100, height: 60 },
        destination: 'studio',
      },
      ctx,
      ctx.signal,
    );
    expect(fallbackRes.warnings.some((w) => w.code === 'FALLBACK_USED')).toBe(true);

    // Element not found + no region -> NOT_FOUND
    content.scrollElementIntoView.mockResolvedValueOnce(null);
    content.getElementInfo.mockResolvedValueOnce(null);
    await expect(
      strategy.capture(
        { id: 'e3', tabId: 1, mode: 'element', elementSelector: '#missing', destination: 'studio' },
        ctx,
        ctx.signal,
      ),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof PSnapError && err.code === PSNAP_ERROR_CODES.NOT_FOUND,
    );

    // Transformed + clipped element -> uses visualRect and emits warnings
    content.scrollElementIntoView.mockResolvedValueOnce({
      selector: '#rotated-card',
      tagName: 'DIV',
      rect: { x: 0, y: 0, width: 100, height: 100 },
      visualRect: { x: 12, y: 18, width: 140, height: 110 },
      documentRect: { x: 12, y: 18, width: 140, height: 110 },
      isCrossOriginIframe: false,
      hasTransform: true,
      isClipped: true,
    });
    const txRes = await strategy.capture(
      {
        id: 'e4',
        tabId: 1,
        mode: 'element',
        elementSelector: '#rotated-card',
        destination: 'studio',
      },
      ctx,
      ctx.signal,
    );
    expect(txRes.cssDimensions).toEqual({ width: 140, height: 110 });
    expect(
      txRes.warnings.filter((w) => w.code === 'DYNAMIC_CONTENT').length,
    ).toBeGreaterThanOrEqual(2);

    // Zero-size element -> CAPTURE_FAILED
    content.scrollElementIntoView.mockResolvedValueOnce({
      selector: '#collapsed',
      tagName: 'DIV',
      rect: { x: 0, y: 0, width: 0, height: 50 },
      documentRect: { x: 0, y: 0, width: 0, height: 50 },
      isCrossOriginIframe: false,
      hasTransform: false,
      isClipped: false,
    });
    await expect(
      strategy.capture(
        {
          id: 'e5',
          tabId: 1,
          mode: 'element',
          elementSelector: '#collapsed',
          destination: 'studio',
        },
        ctx,
        ctx.signal,
      ),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof PSnapError && err.code === PSNAP_ERROR_CODES.CAPTURE_FAILED,
    );
    await runCleanups();
  });
});
