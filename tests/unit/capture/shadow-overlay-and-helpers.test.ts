import { afterEach, describe, expect, it, vi } from 'vitest';
import { CleanupManager } from '@/capture/cleanup';
import {
  captureScrollTreeSnapshot,
  collectPrivacyScanInput,
  getContainerInfoBySelector,
  getPageMetrics,
  restoreScrollTreeSnapshot,
  scrollContainerToPosition,
  setFixedElementsHidden,
  waitForPageSettle,
} from '@/capture/selection/domCaptureHelpers';
import { ShadowOverlay } from '@/capture/selection/ShadowOverlay';
import {
  assertNotAborted,
  base64ToBlob,
  createCaptureRateLimiter,
  dataUrlToBlob,
  decodeRawFrame,
  prepareCleanCapture,
  runDelayIfNeeded,
} from '@/capture/strategies/captureHelpers';

afterEach(() => {
  document.body.innerHTML = '';
  document.querySelectorAll('[data-psnap-overlay]').forEach((el) => el.remove());
  vi.useRealTimers();
});

describe('ShadowOverlay keyboard nudging, confirm, cancel & hide/restore', () => {
  it('nudges initial rect by 1px and 10px (Shift), confirms on Enter, and hides/restores cleanly', async () => {
    const getCtxSpy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    try {
      const overlay = new ShadowOverlay();
      const p = overlay.select({
        initialRect: { x: 100, y: 120, width: 240, height: 180 },
        aspectRatio: 'free',
        showRulers: true,
        showCrosshairs: true,
        snapEnabled: false,
      });

      const host = document.querySelector('[data-psnap-overlay="region"]') as HTMLElement | null;
      expect(host).not.toBeNull();

      // Zero-bleed hide/restore
      await overlay.hideForCapture();
      expect(host?.style.getPropertyValue('display')).toBe('none');
      overlay.restoreAfterCapture();
      expect(host?.style.getPropertyValue('display')).toBe('');

      // Nudge right 1px, down 10px (Shift+ArrowDown)
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowDown', shiftKey: true, bubbles: true }),
      );
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

      const result = await p;
      expect(result).not.toBeNull();
      expect(result?.rect.x).toBe(101);
      expect(result?.rect.y).toBe(130);
      expect(result?.rect.width).toBe(240);
      expect(result?.rect.height).toBe(180);
      expect(document.querySelector('[data-psnap-overlay="region"]')).toBeNull();
    } finally {
      getCtxSpy.mockRestore();
    }
  });

  it('cancels cleanly on Escape and removes overlay host', async () => {
    const getCtxSpy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    try {
      const overlay = new ShadowOverlay();
      const p = overlay.select({
        initialRect: { x: 20, y: 20, width: 100, height: 100 },
      });
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      expect(await p).toBeNull();
      expect(document.querySelector('[data-psnap-overlay="region"]')).toBeNull();
    } finally {
      getCtxSpy.mockRestore();
    }
  });
});

describe('domCaptureHelpers', () => {
  it('reads page metrics, settles, toggles fixed elements, and snapshots/restores scroll tree', async () => {
    const header = document.createElement('header');
    header.style.position = 'fixed';
    header.style.top = '0px';
    header.getBoundingClientRect = () =>
      ({
        left: 0,
        top: 0,
        right: 1200,
        bottom: 64,
        width: 1200,
        height: 64,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect;
    document.body.appendChild(header);

    const scroller = document.createElement('div');
    scroller.id = 'panel';
    scroller.style.overflowY = 'auto';
    Object.defineProperty(scroller, 'scrollHeight', { value: 900, configurable: true });
    Object.defineProperty(scroller, 'clientHeight', { value: 300, configurable: true });
    Object.defineProperty(scroller, 'scrollWidth', { value: 400, configurable: true });
    Object.defineProperty(scroller, 'clientWidth', { value: 400, configurable: true });
    scroller.getBoundingClientRect = () =>
      ({
        left: 0,
        top: 64,
        right: 400,
        bottom: 364,
        width: 400,
        height: 300,
        x: 0,
        y: 64,
        toJSON: () => ({}),
      }) as DOMRect;
    scroller.scrollTop = 120;
    document.body.appendChild(scroller);

    const metrics = getPageMetrics();
    expect(metrics.viewportWidth).toBeGreaterThan(0);
    expect(metrics.hasFixedElements).toBe(true);

    await waitForPageSettle({ waitFonts: false, triggerLazyImages: false, timeoutMs: 20 });

    const info = getContainerInfoBySelector('#panel');
    expect(info?.selector).toBe('#panel');
    expect(info?.scrollHeight).toBe(900);
    expect(getContainerInfoBySelector('#missing-node')).toBeNull();

    const scrollRes = await scrollContainerToPosition('#panel', 0, 200);
    expect(scrollRes.y).toBe(200);
    expect(scrollRes.changed).toBe(true);
    expect((await scrollContainerToPosition('#missing', 0, 0)).changed).toBe(false);

    const cleanup = new CleanupManager();
    expect(setFixedElementsHidden(true, cleanup)).toBeGreaterThanOrEqual(1);
    expect(header.style.getPropertyValue('visibility')).toBe('hidden');
    expect(header.style.getPropertyValue('pointer-events')).toBe('none');
    expect(setFixedElementsHidden(false, cleanup)).toBeGreaterThanOrEqual(1);
    expect(header.style.getPropertyValue('visibility')).toBe('');
    expect(header.style.getPropertyValue('pointer-events')).toBe('');

    const origScrollTo = window.scrollTo;
    window.scrollTo = vi.fn() as typeof window.scrollTo;
    const snap = captureScrollTreeSnapshot('tok-1');
    scroller.scrollTop = 0;
    restoreScrollTreeSnapshot(snap);
    expect(scroller.scrollTop).toBe(200);
    window.scrollTo = origScrollTo;
  });

  it('collects privacy scan text nodes and form field metadata', () => {
    const p = document.createElement('p');
    p.textContent = 'Contact alex@example.test';
    p.getBoundingClientRect = () =>
      ({
        left: 10,
        top: 10,
        right: 200,
        bottom: 30,
        width: 190,
        height: 20,
        x: 10,
        y: 10,
        toJSON: () => ({}),
      }) as DOMRect;
    document.body.appendChild(p);

    const label = document.createElement('label');
    label.htmlFor = 'pw';
    label.textContent = 'Password';
    const input = document.createElement('input');
    input.id = 'pw';
    input.type = 'password';
    input.value = 'demo-secret';
    input.getBoundingClientRect = () =>
      ({
        left: 10,
        top: 40,
        right: 210,
        bottom: 70,
        width: 200,
        height: 30,
        x: 10,
        y: 40,
        toJSON: () => ({}),
      }) as DOMRect;
    document.body.append(label, input);

    const origRangeRect = (Range.prototype as { getBoundingClientRect?: () => DOMRect })
      .getBoundingClientRect;
    (Range.prototype as { getBoundingClientRect: () => DOMRect }).getBoundingClientRect = () =>
      ({
        left: 10,
        top: 10,
        right: 200,
        bottom: 30,
        width: 190,
        height: 20,
        x: 10,
        y: 10,
        toJSON: () => ({}),
      }) as DOMRect;
    try {
      const scan = collectPrivacyScanInput();
      expect(scan.textNodes.some((n) => n.text.includes('alex@example.test'))).toBe(true);
      expect(scan.formFields).toHaveLength(1);
      expect(scan.formFields[0]?.label).toBe('Password');
      expect(scan.formFields[0]?.hasValue).toBe(true);
    } finally {
      if (origRangeRect) {
        (Range.prototype as { getBoundingClientRect?: () => DOMRect }).getBoundingClientRect =
          origRangeRect;
      } else {
        delete (Range.prototype as { getBoundingClientRect?: () => DOMRect }).getBoundingClientRect;
      }
    }
  });
});

describe('captureHelpers utility & error branches', () => {
  it('converts base64/dataURL blobs, enforces abort, and runs clean-capture & rate limiter', async () => {
    const b64 = btoa('hello');
    const blob = base64ToBlob(b64, 'image/png');
    expect(blob.size).toBe(5);
    expect(dataUrlToBlob(`data:image/png;base64,${b64}`).size).toBe(5);

    const rgba = { width: 2, height: 2, data: new Uint8ClampedArray(16) };
    const decoded = await decodeRawFrame(
      { kind: 'rgba', buffer: rgba, width: 2, height: 2 },
      { browser: {} as never, content: {} as never },
    );
    expect(decoded.kind).toBe('rgba');

    const aborted = new AbortController();
    aborted.abort();
    expect(() => assertNotAborted(aborted.signal, 'step')).toThrow(/cancel/i);

    let clock = 100;
    const sleeps: number[] = [];
    const rl = createCaptureRateLimiter({
      browser: {} as never,
      content: {} as never,
      minCaptureIntervalMs: 550,
      now: () => clock,
      sleep: async (ms) => {
        sleeps.push(ms);
        clock += ms;
      },
    });
    await rl.wait(new AbortController().signal);
    clock += 100;
    await rl.wait(new AbortController().signal);
    expect(sleeps).toEqual([450]);

    const restorePage = vi.fn(async () => undefined);
    const applyCleanCapture = vi.fn(async () => 'tok');
    const deps = {
      browser: {} as never,
      content: { applyCleanCapture, restorePage } as never,
      sleep: async () => undefined,
    };
    const cleanup = await prepareCleanCapture(
      {
        id: 'r1',
        tabId: 1,
        mode: 'viewport',
        cleanCapture: { hiddenSelectors: ['.ad'], freezeAnimations: true },
        destination: 'studio',
      },
      deps,
      {
        jobId: 'j1',
        signal: new AbortController().signal,
        reportProgress: () => undefined,
        emitWarning: () => undefined,
        getTabInfo: async (tabId) => ({ tabId }),
        now: () => 0,
      },
    );
    await cleanup();
    expect(applyCleanCapture).toHaveBeenCalledTimes(1);
    expect(restorePage).toHaveBeenCalledWith(1, 'tok');

    await runDelayIfNeeded(
      { id: 'r2', tabId: 1, mode: 'viewport', delayMs: 100, destination: 'studio' },
      deps,
      new AbortController().signal,
    );
  });
});
