import { afterEach, describe, expect, it, vi } from 'vitest';
import { CleanupManager } from '@/capture/cleanup';
import { applyCleanCapture, CleanCaptureController } from '@/capture/selection/CleanCapture';
import { runCountdownHud } from '@/capture/selection/CountdownHud';
import {
  buildUniqueSelector,
  collectViewportSnapTargets,
  escapeCssIdentifier,
  formatElementLabel,
  isCrossOriginIframe,
  isOverlayNode,
  parsePxValue,
} from '@/capture/selection/domUtils';
import { ElementPicker, extractElementStyles } from '@/capture/selection/ElementPicker';
import { MultiRegionSelector } from '@/capture/selection/MultiRegionSelector';
import {
  OverlaySession,
  applyOverlayRect,
  positionFloatingLabel,
} from '@/capture/selection/OverlaySession';
import { discoverScrollContainers } from '@/capture/selection/ScrollContainerFinder';

afterEach(() => {
  document.body.innerHTML = '';
  document.querySelectorAll('[data-psnap-overlay]').forEach((el) => el.remove());
  vi.useRealTimers();
});

describe('selection/domUtils', () => {
  it('escapes identifiers, builds unique selectors, formats labels, and parses px values', () => {
    const section = document.createElement('section');
    section.id = 'hero-card';
    section.className = 'card featured extra-class';
    const child = document.createElement('div');
    const sibling = document.createElement('div');
    section.append(child, sibling);
    document.body.appendChild(section);

    expect(escapeCssIdentifier('a.b:c')).toContain('a');
    expect(buildUniqueSelector(section)).toBe('#hero-card');
    expect(buildUniqueSelector(sibling)).toContain('nth-of-type(2)');
    expect(formatElementLabel(section)).toBe('section#hero-card.card.featured');
    expect(parsePxValue('14.256px')).toBe(14.26);
    expect(parsePxValue('auto')).toBe(0);
    expect(isOverlayNode(section)).toBe(false);
    expect(isCrossOriginIframe(section)).toBe(false);

    const targets = collectViewportSnapTargets();
    expect(targets.vertical).toContain(0);
    expect(targets.horizontal).toContain(0);
  });

  it('detects opaque sandboxed iframes safely', () => {
    const iframe = document.createElement('iframe');
    Object.defineProperty(iframe, 'contentDocument', { value: null });
    expect(isCrossOriginIframe(iframe)).toBe(true);
  });
});

describe('OverlaySession lifecycle', () => {
  it('mounts Shadow DOM host, hides/restores cleanly, and cleans up via CleanupManager', async () => {
    const cleanup = new CleanupManager();
    const session = new OverlaySession<string>();
    const onTeardown = vi.fn();

    const { host, shadow } = session.mount({
      id: 'test-session',
      styles: '.box { color: white; }',
      cleanup,
      cleanupLabel: 'remove-test',
      onTeardown,
    });
    expect(isOverlayNode(host)).toBe(true);
    expect(shadow.querySelector('style')).not.toBeNull();

    const box = document.createElement('div');
    applyOverlayRect(box, 10, 20, 100, 50);
    expect(box.style.width).toBe('100px');
    positionFloatingLabel(box, { x: 10, y: 100, width: 100, height: 50 }, 180);
    expect(box.style.top).toBe('66px');

    await session.hideForCapture();
    expect(host.style.getPropertyValue('display')).toBe('none');
    session.restoreAfterCapture();
    expect(host.style.getPropertyValue('display')).toBe('');

    const resultPromise = session.awaitResult();
    session.finish('done');
    expect(await resultPromise).toBe('done');
    expect(onTeardown).toHaveBeenCalledTimes(1);
    expect(host.isConnected).toBe(false);
  });

  it('cancels on AbortSignal without leaving overlay nodes', async () => {
    const controller = new AbortController();
    const session = new OverlaySession<string>();
    session.mount({
      id: 'abort-session',
      styles: '',
      cleanupLabel: 'remove',
    });
    const p = session.awaitResult(controller.signal);
    controller.abort();
    expect(await p).toBeNull();
    expect(document.querySelector('[data-psnap-overlay="abort-session"]')).toBeNull();
  });
});

describe('CleanCapture', () => {
  it('hides valid selectors, records invalid ones, freezes animations, and restores everything', async () => {
    const cleanup = new CleanupManager();
    const banner = document.createElement('div');
    banner.className = 'cookie-banner';
    document.body.appendChild(banner);

    const res = applyCleanCapture({
      hiddenSelectors: ['.cookie-banner', '   ', 'div[invalid='],
      freezeAnimations: true,
      cleanup,
    });
    expect(res.hiddenCount).toBe(1);
    expect(res.matchedSelectors).toEqual(['.cookie-banner']);
    expect(res.invalidSelectors).toEqual(['div[invalid=']);
    expect(res.animationsFrozen).toBe(true);
    expect(banner.style.getPropertyValue('display')).toBe('none');

    await cleanup.run();
    expect(banner.style.getPropertyValue('display')).toBe('');
    expect(document.querySelector('style[data-psnap-freeze-style]')).toBeNull();
  });

  it('supports CleanCaptureController startInteractive, Escape cancel, and full teardown', async () => {
    const cleanup = new CleanupManager();
    const ctrl = new CleanCaptureController();
    const p = ctrl.startInteractive(cleanup, { freezeAnimations: true });
    const host = document.querySelector('[data-psnap-overlay="clean-capture"]');
    expect(host).not.toBeNull();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(await p).toBeNull();
    expect(document.querySelector('[data-psnap-overlay="clean-capture"]')).toBeNull();
  });
});

describe('CountdownHud', () => {
  it('returns immediately for 0ms and respects pre-aborted signals', async () => {
    expect(await runCountdownHud({ durationMs: 0 })).toEqual({
      completed: true,
      cancelled: false,
      elapsedMs: 0,
    });
    const controller = new AbortController();
    controller.abort();
    const cancelled = await runCountdownHud({ durationMs: 500, signal: controller.signal });
    expect(cancelled.cancelled).toBe(true);
    expect(document.querySelector('[data-psnap-overlay="countdown"]')).toBeNull();
  });

  it('completes countdown and removes HUD host before resolving', async () => {
    const res = await runCountdownHud({ durationMs: 30, label: 'Capturing' });
    expect(res.completed).toBe(true);
    expect(res.cancelled).toBe(false);
    expect(document.querySelector('[data-psnap-overlay="countdown"]')).toBeNull();
  });
});

describe('ElementPicker & XSS safety', () => {
  it('extracts computed element styles cleanly', () => {
    const btn = document.createElement('button');
    btn.id = 'cta';
    btn.textContent = 'Save';
    btn.style.padding = '8px 16px';
    btn.style.color = 'rgb(244, 244, 248)';
    btn.style.backgroundColor = 'rgb(19, 19, 27)';
    document.body.appendChild(btn);

    const spec = extractElementStyles(btn);
    expect(spec.tagName).toBe('button');
    expect(spec.selector).toBe('#cta');
    expect(spec.padding).toEqual({ top: 8, right: 16, bottom: 8, left: 16 });
    expect(spec.color).toBe('rgb(244, 244, 248)');
    expect(spec.isCrossOriginIframe).toBe(false);
  });

  it('renders hovered class names safely via textContent (no XSS injection) and cancels on Escape', async () => {
    const parent = document.createElement('section');
    const evil = document.createElement('div');
    evil.className = '<img src=x onerror=alert(1)>';
    parent.appendChild(evil);
    document.body.appendChild(parent);

    const origElementFromPoint = (document as { elementFromPoint?: unknown }).elementFromPoint;
    (document as { elementFromPoint: (x: number, y: number) => Element | null }).elementFromPoint =
      () => evil;
    try {
      const picker = new ElementPicker();
      const p = picker.pick();
      const host = document.querySelector('[data-psnap-overlay="element-picker"]');
      expect(host?.shadowRoot).not.toBeNull();

      document.dispatchEvent(
        new MouseEvent('mousemove', { clientX: 10, clientY: 10, bubbles: true }),
      );
      expect(host?.shadowRoot?.querySelectorAll('img')).toHaveLength(0);
      expect(host?.shadowRoot?.textContent).toContain('div');

      // Exercise ArrowUp parent / ArrowDown child hierarchy stepping
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      expect(await p).toBeNull();
      expect(document.querySelector('[data-psnap-overlay="element-picker"]')).toBeNull();
    } finally {
      if (origElementFromPoint) {
        (document as { elementFromPoint?: unknown }).elementFromPoint = origElementFromPoint;
      } else {
        delete (document as { elementFromPoint?: unknown }).elementFromPoint;
      }
    }
  });
});

describe('ScrollContainerFinder', () => {
  it('discovers vertical, nested, and sticky-header scrollable containers', () => {
    const outer = document.createElement('div');
    outer.id = 'outer-scroll';
    outer.style.overflowY = 'auto';
    Object.defineProperty(outer, 'scrollHeight', { value: 900 });
    Object.defineProperty(outer, 'clientHeight', { value: 300 });
    Object.defineProperty(outer, 'scrollWidth', { value: 400 });
    Object.defineProperty(outer, 'clientWidth', { value: 400 });
    outer.getBoundingClientRect = () =>
      ({
        left: 0,
        top: 0,
        right: 400,
        bottom: 300,
        width: 400,
        height: 300,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect;

    const sticky = document.createElement('div');
    sticky.style.position = 'sticky';
    sticky.getBoundingClientRect = () =>
      ({
        left: 0,
        top: 0,
        right: 400,
        bottom: 40,
        width: 400,
        height: 40,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect;
    outer.appendChild(sticky);

    const inner = document.createElement('div');
    inner.id = 'inner-scroll';
    inner.style.overflowX = 'scroll';
    Object.defineProperty(inner, 'scrollWidth', { value: 1000 });
    Object.defineProperty(inner, 'clientWidth', { value: 300 });
    Object.defineProperty(inner, 'scrollHeight', { value: 200 });
    Object.defineProperty(inner, 'clientHeight', { value: 200 });
    inner.getBoundingClientRect = () =>
      ({
        left: 10,
        top: 50,
        right: 310,
        bottom: 250,
        width: 300,
        height: 200,
        x: 10,
        y: 50,
        toJSON: () => ({}),
      }) as DOMRect;
    outer.appendChild(inner);
    document.body.appendChild(outer);

    const found = discoverScrollContainers(document);
    expect(found).toHaveLength(2);
    const outerInfo = found.find((c) => c.selector === '#outer-scroll');
    const innerInfo = found.find((c) => c.selector === '#inner-scroll');
    expect(outerInfo?.scrollDirection).toBe('vertical');
    expect(outerInfo?.stickyHeaders).toHaveLength(1);
    expect(innerInfo?.scrollDirection).toBe('horizontal');
    expect(innerInfo?.isNested).toBe(true);
    expect(innerInfo?.parentContainerSelector).toBe('#outer-scroll');
  });
});

describe('MultiRegionSelector', () => {
  it('mounts overlay, hides/restores cleanly, and cancels on Escape', async () => {
    const selector = new MultiRegionSelector();
    const p = selector.select({ maxRegions: 5 });
    expect(document.querySelector('[data-psnap-overlay="multi-region"]')).not.toBeNull();
    await selector.hideForCapture();
    selector.restoreAfterCapture();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(await p).toBeNull();
    expect(document.querySelector('[data-psnap-overlay="multi-region"]')).toBeNull();
  });
});
