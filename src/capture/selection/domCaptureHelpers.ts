import type { CleanupManager } from '../cleanup/CleanupManager';
import type {
  ContainerInfo,
  ContainerScrollResult,
  ElementInfo,
  PageMetrics,
} from '../strategies/types';
import {
  buildUniqueSelector,
  escapeCssIdentifier,
  isCrossOriginIframe,
  isOverlayNode,
  parsePxValue,
  waitAnimationFrames,
} from './domUtils';
import { discoverScrollContainers } from './ScrollContainerFinder';

const FIXED_HIDDEN_ATTR = 'data-psnap-fixed-hidden';
const fixedRestoreCallbacks = new WeakMap<HTMLElement, () => void>();

export interface ScrollTreeSnapshot {
  readonly token: string;
  readonly windowX: number;
  readonly windowY: number;
  readonly windowBehavior: string;
  readonly windowBehaviorPrio: string;
  readonly elements: Array<{
    readonly el: Element;
    readonly left: number;
    readonly top: number;
    readonly behavior: string;
    readonly behaviorPrio: string;
  }>;
}

export interface RawPrivacyTextNode {
  readonly id: string;
  readonly text: string;
  readonly rect: { x: number; y: number; width: number; height: number };
  readonly source: 'dom-text';
}

export interface RawPrivacyFormField {
  readonly id: string;
  readonly tagName: string;
  readonly type?: string;
  readonly name?: string;
  readonly autocomplete?: string;
  readonly label?: string;
  readonly rect: { x: number; y: number; width: number; height: number };
  readonly hasValue: boolean;
}

function getScrollingRoot(): HTMLElement {
  return (document.scrollingElement as HTMLElement | null) ?? document.documentElement;
}

function detectStickyHeaderHeight(): number {
  let maxHeader = 0;
  const candidates = document.querySelectorAll(
    'header, nav, [role="banner"], [class*="header"], [class*="nav"]',
  );
  const limit = Math.min(candidates.length, 60);
  for (let i = 0; i < limit; i += 1) {
    const el = candidates[i];
    if (!el || isOverlayNode(el)) continue;
    const style = window.getComputedStyle(el);
    if (style.position === 'fixed' || style.position === 'sticky') {
      const r = el.getBoundingClientRect();
      if (
        r.top <= 4 &&
        r.width >= window.innerWidth * 0.5 &&
        r.height > maxHeader &&
        r.height <= 240
      ) {
        maxHeader = Math.round(r.height);
      }
    }
  }
  return maxHeader;
}

function hasFixedElements(): boolean {
  const nodes = document.querySelectorAll('header, nav, aside, footer, div, section');
  const limit = Math.min(nodes.length, 250);
  for (let i = 0; i < limit; i += 1) {
    const el = nodes[i];
    if (!el || isOverlayNode(el)) continue;
    const pos = window.getComputedStyle(el).position;
    if (pos === 'fixed' || pos === 'sticky') return true;
  }
  return false;
}

export function getPageMetrics(): PageMetrics {
  const root = getScrollingRoot();
  const body = document.body;
  const scrollWidth = Math.max(root.scrollWidth, body?.scrollWidth ?? 0, window.innerWidth);
  const scrollHeight = Math.max(root.scrollHeight, body?.scrollHeight ?? 0, window.innerHeight);
  return {
    scrollWidth,
    scrollHeight,
    viewportWidth: window.innerWidth,
    viewportHeight: window.innerHeight,
    scrollX: window.scrollX,
    scrollY: window.scrollY,
    devicePixelRatio: window.devicePixelRatio || 1,
    stickyHeaderHeight: detectStickyHeaderHeight(),
    hasFixedElements: hasFixedElements(),
    url: window.location.href,
    title: document.title,
  };
}

export async function waitForPageSettle(
  options: {
    waitFonts?: boolean;
    triggerLazyImages?: boolean;
    timeoutMs?: number;
  } = {},
): Promise<void> {
  const timeoutMs = Math.min(5000, Math.max(100, options.timeoutMs ?? 1500));

  if (options.triggerLazyImages) {
    const images = Array.from(document.querySelectorAll<HTMLImageElement>('img'));
    const pending: Promise<void>[] = [];
    for (const img of images) {
      if (img.loading === 'lazy') {
        img.loading = 'eager';
      }
      if (!img.complete) {
        pending.push(
          new Promise<void>((resolve) => {
            const done = () => resolve();
            img.addEventListener('load', done, { once: true });
            img.addEventListener('error', done, { once: true });
          }),
        );
      }
    }
    if (pending.length > 0) {
      await Promise.race([
        Promise.allSettled(pending),
        new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
      ]);
    }
  }

  if (options.waitFonts && 'fonts' in document && document.fonts?.ready) {
    await Promise.race([
      document.fonts.ready.then(() => undefined),
      new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
    ]);
  }

  await waitAnimationFrames(2);
}

export async function scrollPageTo(x: number, y: number): Promise<{ x: number; y: number }> {
  const root = getScrollingRoot();
  const prevBehavior = root.style.getPropertyValue('scroll-behavior');
  const prevPrio = root.style.getPropertyPriority('scroll-behavior');
  root.style.setProperty('scroll-behavior', 'auto', 'important');
  window.scrollTo({ left: x, top: y, behavior: 'instant' as ScrollBehavior });
  if (prevBehavior) {
    root.style.setProperty('scroll-behavior', prevBehavior, prevPrio);
  } else {
    root.style.removeProperty('scroll-behavior');
  }
  await waitAnimationFrames(2);
  return { x: window.scrollX, y: window.scrollY };
}

export function getElementInfoBySelector(selector: string): ElementInfo | null {
  let el: Element | null = null;
  try {
    el = document.querySelector(selector);
  } catch {
    return null;
  }
  if (!el || isOverlayNode(el)) return null;

  const r = el.getBoundingClientRect();
  const style = window.getComputedStyle(el);
  const crossOrigin = isCrossOriginIframe(el);
  const hasTransform = style.transform !== 'none' && style.transform !== '';
  const isClipped =
    style.overflow !== 'visible' ||
    style.overflowX !== 'visible' ||
    style.overflowY !== 'visible' ||
    style.clipPath !== 'none';

  return {
    selector: buildUniqueSelector(el),
    tagName: el.tagName.toLowerCase(),
    rect: { x: r.left, y: r.top, width: r.width, height: r.height },
    documentRect: {
      x: r.left + window.scrollX,
      y: r.top + window.scrollY,
      width: r.width,
      height: r.height,
    },
    visualRect: { x: r.left, y: r.top, width: r.width, height: r.height },
    isCrossOriginIframe: crossOrigin,
    isClipped,
    hasTransform,
    padding: {
      top: parsePxValue(style.paddingTop),
      right: parsePxValue(style.paddingRight),
      bottom: parsePxValue(style.paddingBottom),
      left: parsePxValue(style.paddingLeft),
    },
  };
}

export async function scrollElementIntoViewBySelector(
  selector: string,
): Promise<ElementInfo | null> {
  let el: Element | null = null;
  try {
    el = document.querySelector(selector);
  } catch {
    return null;
  }
  if (!el || isOverlayNode(el)) return null;
  el.scrollIntoView({
    block: 'center',
    inline: 'center',
    behavior: 'instant' as ScrollBehavior,
  });
  await waitAnimationFrames(2);
  return getElementInfoBySelector(selector);
}

export function getContainerInfoBySelector(selector?: string): ContainerInfo | null {
  const discovered = discoverScrollContainers();
  const targetInfo = selector
    ? (discovered.find((item) => item.selector === selector) ?? null)
    : (discovered[0] ?? null);

  if (!targetInfo && selector) {
    try {
      const el = document.querySelector(selector);
      if (el) {
        const r = el.getBoundingClientRect();
        return {
          selector,
          viewportRect: { x: r.left, y: r.top, width: r.width, height: r.height },
          scrollWidth: el.scrollWidth,
          scrollHeight: el.scrollHeight,
          clientWidth: el.clientWidth,
          clientHeight: el.clientHeight,
          scrollLeft: el.scrollLeft,
          scrollTop: el.scrollTop,
          stickyHeaderHeight: 0,
          hasNestedScroll: false,
          devicePixelRatio: window.devicePixelRatio || 1,
        };
      }
    } catch {
      return null;
    }
    return null;
  }

  if (!targetInfo) return null;
  const stickyHeaderHeight = targetInfo.stickyHeaders.reduce(
    (max, h) => Math.max(max, h.rect.height),
    0,
  );
  const hasNestedScroll = discovered.some(
    (other) => other.parentContainerSelector === targetInfo.selector,
  );

  return {
    selector: targetInfo.selector,
    viewportRect: targetInfo.rect,
    scrollWidth: targetInfo.scrollWidth,
    scrollHeight: targetInfo.scrollHeight,
    clientWidth: targetInfo.clientWidth,
    clientHeight: targetInfo.clientHeight,
    scrollLeft: targetInfo.scrollLeft,
    scrollTop: targetInfo.scrollTop,
    stickyHeaderHeight,
    isVirtualized: false,
    hasNestedScroll,
    devicePixelRatio: window.devicePixelRatio || 1,
  };
}

export async function scrollContainerToPosition(
  selector: string | undefined,
  x: number,
  y: number,
): Promise<ContainerScrollResult> {
  const target: Element | null = selector
    ? (() => {
        try {
          return document.querySelector(selector);
        } catch {
          return null;
        }
      })()
    : getScrollingRoot();

  if (!target) {
    return { x: 0, y: 0, scrollWidth: 0, scrollHeight: 0, changed: false };
  }

  const prevX = target.scrollLeft;
  const prevY = target.scrollTop;
  const el = target instanceof HTMLElement ? target : null;
  const prevBehavior = el?.style.getPropertyValue('scroll-behavior') ?? '';
  const prevPrio = el?.style.getPropertyPriority('scroll-behavior') ?? '';
  if (el) el.style.setProperty('scroll-behavior', 'auto', 'important');

  target.scrollLeft = x;
  target.scrollTop = y;

  if (el) {
    if (prevBehavior) el.style.setProperty('scroll-behavior', prevBehavior, prevPrio);
    else el.style.removeProperty('scroll-behavior');
  }

  await waitAnimationFrames(2);
  return {
    x: target.scrollLeft,
    y: target.scrollTop,
    scrollWidth: target.scrollWidth,
    scrollHeight: target.scrollHeight,
    changed: target.scrollLeft !== prevX || target.scrollTop !== prevY,
  };
}

export function setFixedElementsHidden(
  hidden: boolean,
  cleanup: CleanupManager,
  containerSelector?: string,
): number {
  const scope: ParentNode = containerSelector
    ? (() => {
        try {
          return document.querySelector(containerSelector) ?? document;
        } catch {
          return document;
        }
      })()
    : document;

  if (!hidden) {
    const marked = Array.from(document.querySelectorAll<HTMLElement>(`[${FIXED_HIDDEN_ATTR}]`));
    for (const el of marked) {
      const restore = fixedRestoreCallbacks.get(el);
      if (restore) {
        restore();
        fixedRestoreCallbacks.delete(el);
      } else {
        const prevVis = el.getAttribute(`${FIXED_HIDDEN_ATTR}-vis`) ?? '';
        const prevVisPrio = el.getAttribute(`${FIXED_HIDDEN_ATTR}-prio`) ?? '';
        const prevPe = el.getAttribute(`${FIXED_HIDDEN_ATTR}-pe`) ?? '';
        const prevPePrio = el.getAttribute(`${FIXED_HIDDEN_ATTR}-pe-prio`) ?? '';
        if (prevVis) el.style.setProperty('visibility', prevVis, prevVisPrio);
        else el.style.removeProperty('visibility');
        if (prevPe) el.style.setProperty('pointer-events', prevPe, prevPePrio);
        else el.style.removeProperty('pointer-events');
      }
      el.removeAttribute(FIXED_HIDDEN_ATTR);
      el.removeAttribute(`${FIXED_HIDDEN_ATTR}-vis`);
      el.removeAttribute(`${FIXED_HIDDEN_ATTR}-prio`);
      el.removeAttribute(`${FIXED_HIDDEN_ATTR}-pe`);
      el.removeAttribute(`${FIXED_HIDDEN_ATTR}-pe-prio`);
    }
    return marked.length;
  }

  let count = 0;
  const candidates = scope.querySelectorAll<HTMLElement>('*');
  for (const el of Array.from(candidates)) {
    if (isOverlayNode(el) || el.hasAttribute(FIXED_HIDDEN_ATTR)) continue;
    const pos = window.getComputedStyle(el).position;
    if (pos === 'fixed' || pos === 'sticky') {
      el.setAttribute(FIXED_HIDDEN_ATTR, '1');
      el.setAttribute(`${FIXED_HIDDEN_ATTR}-vis`, el.style.getPropertyValue('visibility'));
      el.setAttribute(`${FIXED_HIDDEN_ATTR}-prio`, el.style.getPropertyPriority('visibility'));
      el.setAttribute(`${FIXED_HIDDEN_ATTR}-pe`, el.style.getPropertyValue('pointer-events'));
      el.setAttribute(
        `${FIXED_HIDDEN_ATTR}-pe-prio`,
        el.style.getPropertyPriority('pointer-events'),
      );
      const restore = cleanup.hideElement(el, 'visibility', 'restore-fixed-element');
      fixedRestoreCallbacks.set(el, restore);
      count += 1;
    }
  }
  return count;
}

export function captureScrollTreeSnapshot(token: string): ScrollTreeSnapshot {
  const root = getScrollingRoot();
  const elements: ScrollTreeSnapshot['elements'] = [];
  for (const info of discoverScrollContainers()) {
    try {
      const el = document.querySelector(info.selector);
      if (!el) continue;
      const style = el instanceof HTMLElement ? el.style : null;
      elements.push({
        el,
        left: el.scrollLeft,
        top: el.scrollTop,
        behavior: style?.getPropertyValue('scroll-behavior') ?? '',
        behaviorPrio: style?.getPropertyPriority('scroll-behavior') ?? '',
      });
    } catch {
      // Skip detached or invalid selector.
    }
  }
  return {
    token,
    windowX: window.scrollX,
    windowY: window.scrollY,
    windowBehavior: root.style.getPropertyValue('scroll-behavior'),
    windowBehaviorPrio: root.style.getPropertyPriority('scroll-behavior'),
    elements,
  };
}

export function restoreScrollTreeSnapshot(snapshot: ScrollTreeSnapshot): void {
  for (const item of snapshot.elements) {
    if (!item.el.isConnected) continue;
    const htmlEl = item.el instanceof HTMLElement ? item.el : null;
    if (htmlEl) htmlEl.style.setProperty('scroll-behavior', 'auto', 'important');
    item.el.scrollLeft = item.left;
    item.el.scrollTop = item.top;
    if (htmlEl) {
      if (item.behavior)
        htmlEl.style.setProperty('scroll-behavior', item.behavior, item.behaviorPrio);
      else htmlEl.style.removeProperty('scroll-behavior');
    }
  }

  const root = getScrollingRoot();
  root.style.setProperty('scroll-behavior', 'auto', 'important');
  window.scrollTo({
    left: snapshot.windowX,
    top: snapshot.windowY,
    behavior: 'instant' as ScrollBehavior,
  });
  if (snapshot.windowBehavior) {
    root.style.setProperty('scroll-behavior', snapshot.windowBehavior, snapshot.windowBehaviorPrio);
  } else {
    root.style.removeProperty('scroll-behavior');
  }
}

export function collectPrivacyScanInput(maxNodes = 400): {
  textNodes: RawPrivacyTextNode[];
  formFields: RawPrivacyFormField[];
} {
  const textNodes: RawPrivacyTextNode[] = [];
  const walker = document.createTreeWalker(
    document.body ?? document.documentElement,
    NodeFilter.SHOW_TEXT,
  );
  let node: Node | null = walker.nextNode();
  let seq = 0;

  while (node && textNodes.length < maxNodes) {
    const parent = node.parentElement;
    if (
      parent &&
      !isOverlayNode(parent) &&
      parent.tagName !== 'SCRIPT' &&
      parent.tagName !== 'STYLE' &&
      parent.tagName !== 'NOSCRIPT'
    ) {
      const value = node.textContent?.trim() ?? '';
      if (value.length >= 4 && value.length <= 500) {
        const range = document.createRange();
        range.selectNodeContents(node);
        const r = range.getBoundingClientRect();
        if (r.width > 1 && r.height > 1) {
          seq += 1;
          textNodes.push({
            id: `txt-${seq}`,
            text: value,
            rect: {
              x: Math.round(r.left + window.scrollX),
              y: Math.round(r.top + window.scrollY),
              width: Math.round(r.width),
              height: Math.round(r.height),
            },
            source: 'dom-text',
          });
        }
      }
    }
    node = walker.nextNode();
  }

  const formFields: RawPrivacyFormField[] = [];
  const inputs = document.querySelectorAll<
    HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
  >('input, textarea, select');
  let fseq = 0;
  for (const field of Array.from(inputs)) {
    if (isOverlayNode(field)) continue;
    const r = field.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    fseq += 1;
    const labelText = field.id
      ? document.querySelector(`label[for="${escapeCssIdentifier(field.id)}"]`)?.textContent?.trim()
      : (field.getAttribute('aria-label') ?? undefined);
    formFields.push({
      id: `fld-${fseq}`,
      tagName: field.tagName.toLowerCase(),
      type: field instanceof HTMLInputElement ? field.type : undefined,
      name: field.name || undefined,
      autocomplete: field.getAttribute('autocomplete') || undefined,
      label: labelText || undefined,
      rect: {
        x: Math.round(r.left + window.scrollX),
        y: Math.round(r.top + window.scrollY),
        width: Math.round(r.width),
        height: Math.round(r.height),
      },
      hasValue: Boolean(field.value),
    });
  }

  return { textNodes, formFields };
}
