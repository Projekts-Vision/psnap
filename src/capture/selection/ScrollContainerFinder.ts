import type { CleanupManager } from '../cleanup/CleanupManager';
import { buildUniqueSelector, formatElementLabel, isOverlayNode } from './domUtils';
import type { Rect } from './geometry';
import {
  applyOverlayRect,
  createHintBarWithCancel,
  positionFloatingLabel,
  SessionBackedOverlay,
} from './OverlaySession';
import { SHARED_OVERLAY_BASE_CSS } from './overlayStyles';
import { OVERLAY_ICONS } from './svgIcons';

export interface StickyHeaderInfo {
  readonly selector: string;
  readonly label: string;
  readonly position: 'sticky' | 'fixed';
  readonly rect: Rect;
}

export interface ScrollContainerInfo {
  readonly selector: string;
  readonly tagName: string;
  readonly label: string;
  readonly rect: Rect;
  readonly clientWidth: number;
  readonly clientHeight: number;
  readonly scrollWidth: number;
  readonly scrollHeight: number;
  readonly scrollLeft: number;
  readonly scrollTop: number;
  readonly canScrollX: boolean;
  readonly canScrollY: boolean;
  readonly scrollDirection: 'vertical' | 'horizontal' | 'both';
  readonly stickyHeaders: readonly StickyHeaderInfo[];
  readonly depth: number;
  readonly isNested: boolean;
  readonly parentContainerSelector: string | null;
}

const SCROLLABLE_OVERFLOW = new Set(['auto', 'scroll', 'overlay']);

function isScrollableElement(el: Element): { canScrollX: boolean; canScrollY: boolean } {
  const style = window.getComputedStyle(el);
  return {
    canScrollX: SCROLLABLE_OVERFLOW.has(style.overflowX) && el.scrollWidth > el.clientWidth + 1,
    canScrollY: SCROLLABLE_OVERFLOW.has(style.overflowY) && el.scrollHeight > el.clientHeight + 1,
  };
}

function findInternalStickyHeaders(container: Element): StickyHeaderInfo[] {
  const headers: StickyHeaderInfo[] = [];
  const descendants = container.querySelectorAll('*');
  const limit = Math.min(descendants.length, 400);
  for (let i = 0; i < limit && headers.length < 16; i += 1) {
    const el = descendants[i];
    if (!el || isOverlayNode(el)) continue;
    const pos = window.getComputedStyle(el).position;
    if (pos === 'sticky' || pos === 'fixed') {
      const r = el.getBoundingClientRect();
      if (r.width >= 20 && r.height >= 12) {
        headers.push({
          selector: buildUniqueSelector(el),
          label: formatElementLabel(el),
          position: pos,
          rect: {
            x: Math.round(r.left),
            y: Math.round(r.top),
            width: Math.round(r.width),
            height: Math.round(r.height),
          },
        });
      }
    }
  }
  return headers;
}

function findAncestorContainer(el: Element, containerSet: Map<Element, string>): string | null {
  let parent = el.parentElement;
  while (parent) {
    const sel = containerSet.get(parent);
    if (sel) return sel;
    parent = parent.parentElement;
  }
  return null;
}

function getDomDepth(el: Element): number {
  let depth = 0;
  let current: Element | null = el;
  while (current?.parentElement) {
    depth += 1;
    current = current.parentElement;
  }
  return depth;
}

export function discoverScrollContainers(root: ParentNode = document): ScrollContainerInfo[] {
  const found: Element[] = [];
  const selectorMap = new Map<Element, string>();
  for (const el of Array.from(root.querySelectorAll('*'))) {
    if (isOverlayNode(el) || el.tagName === 'HTML' || el.tagName === 'BODY') continue;
    const { canScrollX, canScrollY } = isScrollableElement(el);
    if (!canScrollX && !canScrollY) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 40 || r.height < 40) continue;
    found.push(el);
    selectorMap.set(el, buildUniqueSelector(el));
  }

  return found.map((el) => {
    const { canScrollX, canScrollY } = isScrollableElement(el);
    const r = el.getBoundingClientRect();
    const parentSelector = findAncestorContainer(el, selectorMap);
    return {
      selector: selectorMap.get(el) ?? buildUniqueSelector(el),
      tagName: el.tagName.toLowerCase(),
      label: formatElementLabel(el),
      rect: {
        x: Math.round(r.left),
        y: Math.round(r.top),
        width: Math.round(r.width),
        height: Math.round(r.height),
      },
      clientWidth: el.clientWidth,
      clientHeight: el.clientHeight,
      scrollWidth: el.scrollWidth,
      scrollHeight: el.scrollHeight,
      scrollLeft: el.scrollLeft,
      scrollTop: el.scrollTop,
      canScrollX,
      canScrollY,
      scrollDirection: canScrollX && canScrollY ? 'both' : canScrollX ? 'horizontal' : 'vertical',
      stickyHeaders: findInternalStickyHeaders(el),
      depth: getDomDepth(el),
      isNested: parentSelector !== null,
      parentContainerSelector: parentSelector,
    };
  });
}

export function saveAllScrollPositions(cleanup: CleanupManager): number {
  let count = 1;
  cleanup.saveScrollPosition(window, 'restore-window-scroll');
  for (const info of discoverScrollContainers()) {
    try {
      const el = document.querySelector(info.selector);
      if (el) {
        cleanup.saveScrollPosition(el, `restore-scroll:${info.selector}`);
        count += 1;
      }
    } catch {
      // Ignore stale selector.
    }
  }
  return count;
}

const FINDER_STYLES = `${SHARED_OVERLAY_BASE_CSS}
.box {
  position: fixed;
  pointer-events: none;
  border: 2px solid #B9A6FF;
  background: rgba(185, 166, 255, 0.12);
  box-shadow: 0 0 0 1px rgba(5, 5, 7, 0.7), 0 0 16px rgba(185, 166, 255, 0.28);
  display: none;
}
.pill {
  position: fixed;
  display: none;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  border-radius: 7px;
  background: rgba(12, 12, 17, 0.96);
  border: 1px solid rgba(185, 166, 255, 0.42);
  color: #F4F4F8;
  font-size: 11.5px;
  pointer-events: none;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
`;

export class ScrollContainerFinder extends SessionBackedOverlay<ScrollContainerInfo> {
  private boxEl: HTMLDivElement | null = null;
  private pillEl: HTMLDivElement | null = null;
  private containers: ScrollContainerInfo[] = [];
  private active: ScrollContainerInfo | null = null;

  private readonly onMoveBound = (e: MouseEvent) => this.handleMove(e);
  private readonly onClickBound = (e: MouseEvent) => this.handleClick(e);
  private readonly onKeyDownBound = (e: KeyboardEvent) => this.handleKeyDown(e);

  async pickContainer(
    options: { cleanup?: CleanupManager; signal?: AbortSignal } = {},
  ): Promise<ScrollContainerInfo | null> {
    if (options.signal?.aborted) return null;
    this.containers = discoverScrollContainers();
    if (this.containers.length === 0) return null;

    const { shadow } = this.session.mount({
      id: 'container-picker',
      styles: FINDER_STYLES,
      cleanup: options.cleanup,
      cleanupLabel: 'remove-container-picker',
      pointerEventsNone: true,
      onTeardown: () => this.unbindListeners(),
    });

    this.boxEl = document.createElement('div');
    this.boxEl.className = 'box';
    this.pillEl = document.createElement('div');
    this.pillEl.className = 'pill';
    const hint = createHintBarWithCancel(
      OVERLAY_ICONS.scroll,
      `Hover & click scrollable container (${this.containers.length} found)`,
      () => this.cancel(),
    );
    shadow.append(this.boxEl, this.pillEl, hint);

    document.addEventListener('mousemove', this.onMoveBound, true);
    document.addEventListener('click', this.onClickBound, true);
    document.addEventListener('keydown', this.onKeyDownBound, true);
    return this.session.awaitResult(options.signal);
  }

  private unbindListeners(): void {
    document.removeEventListener('mousemove', this.onMoveBound, true);
    document.removeEventListener('click', this.onClickBound, true);
    document.removeEventListener('keydown', this.onKeyDownBound, true);
    this.active = null;
  }

  private findContainerAtPoint(x: number, y: number): ScrollContainerInfo | null {
    let best: ScrollContainerInfo | null = null;
    let bestDepth = -1;
    for (const info of this.containers) {
      const r = info.rect;
      const inside = x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height;
      if (inside && info.depth >= bestDepth) {
        best = info;
        bestDepth = info.depth;
      }
    }
    return best;
  }

  private handleMove(e: MouseEvent): void {
    const hit = this.findContainerAtPoint(e.clientX, e.clientY);
    this.active = hit;
    if (!hit || !this.boxEl || !this.pillEl) {
      if (this.boxEl) this.boxEl.style.display = 'none';
      if (this.pillEl) this.pillEl.style.display = 'none';
      return;
    }
    this.boxEl.style.display = 'block';
    applyOverlayRect(this.boxEl, hit.rect.x, hit.rect.y, hit.rect.width, hit.rect.height);
    this.pillEl.style.display = 'inline-flex';
    const stickyNote = hit.stickyHeaders.length > 0 ? ` · ${hit.stickyHeaders.length} sticky` : '';
    this.pillEl.textContent = `${hit.label} · ${hit.scrollDirection} · ${hit.scrollWidth}×${hit.scrollHeight}${stickyNote}`;
    positionFloatingLabel(this.pillEl, hit.rect, 320);
  }

  private handleClick(e: MouseEvent): void {
    if (isOverlayNode(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
    if (this.active) this.session.finish(this.active);
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (e.key === 'Escape') {
      e.preventDefault();
      this.cancel();
    } else if (e.key === 'Enter' && this.active) {
      e.preventDefault();
      this.session.finish(this.active);
    }
  }
}
