export type CleanupCallback = () => void | Promise<void>;

export interface CleanupEntry {
  readonly id?: string;
  readonly label: string;
  readonly restore: CleanupCallback;
}

export interface CleanupError {
  readonly label: string;
  readonly error: unknown;
}

export interface CleanupResult {
  readonly alreadyCleaned: boolean;
  readonly executedCount: number;
  readonly errors: readonly CleanupError[];
}

export interface SavedScrollPosition {
  readonly target: Window | Element;
  readonly scrollLeft: number;
  readonly scrollTop: number;
  readonly scrollBehaviorValue: string;
  readonly scrollBehaviorPriority: string;
}

const FREEZE_STYLE_ATTR = 'data-psnap-freeze-style';

function getWindowScrollTarget(): Element | null {
  return document.scrollingElement ?? document.documentElement ?? null;
}

function captureScrollPosition(target: Window | Element): SavedScrollPosition {
  if (typeof Window !== 'undefined' && target instanceof Window) {
    const root = getWindowScrollTarget();
    const style = root instanceof HTMLElement ? root.style : null;
    return {
      target,
      scrollLeft: target.scrollX,
      scrollTop: target.scrollY,
      scrollBehaviorValue: style?.getPropertyValue('scroll-behavior') ?? '',
      scrollBehaviorPriority: style?.getPropertyPriority('scroll-behavior') ?? '',
    };
  }

  const el = target as Element;
  const style = el instanceof HTMLElement ? el.style : null;
  return {
    target: el,
    scrollLeft: el.scrollLeft,
    scrollTop: el.scrollTop,
    scrollBehaviorValue: style?.getPropertyValue('scroll-behavior') ?? '',
    scrollBehaviorPriority: style?.getPropertyPriority('scroll-behavior') ?? '',
  };
}

function restoreScrollPosition(saved: SavedScrollPosition): void {
  const isWin = typeof Window !== 'undefined' && saved.target instanceof Window;
  const styleEl = isWin
    ? getWindowScrollTarget() instanceof HTMLElement
      ? (getWindowScrollTarget() as HTMLElement)
      : null
    : saved.target instanceof HTMLElement
      ? saved.target
      : null;

  // Disable smooth scroll momentarily so restoration lands on exact coordinates.
  if (styleEl) {
    styleEl.style.setProperty('scroll-behavior', 'auto', 'important');
  }

  if (isWin) {
    (saved.target as Window).scrollTo({
      left: saved.scrollLeft,
      top: saved.scrollTop,
      behavior: 'instant' as ScrollBehavior,
    });
  } else {
    const el = saved.target as Element;
    el.scrollLeft = saved.scrollLeft;
    el.scrollTop = saved.scrollTop;
  }

  if (styleEl) {
    if (saved.scrollBehaviorValue) {
      styleEl.style.setProperty(
        'scroll-behavior',
        saved.scrollBehaviorValue,
        saved.scrollBehaviorPriority,
      );
    } else {
      styleEl.style.removeProperty('scroll-behavior');
    }
  }
}

/**
 * Idempotent LIFO cleanup stack restoring injected styles, hidden elements,
 * frozen animations, overflow tweaks, Shadow DOM hosts, and scroll positions.
 */
export class CleanupManager {
  private readonly stack: CleanupEntry[] = [];
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private readonly trackedIds = new Set<string>();
  private cleanupPromise: Promise<CleanupResult> | null = null;
  private cleaned = false;

  get size(): number {
    return this.stack.length;
  }

  get isCleanedUp(): boolean {
    return this.cleaned;
  }

  get labels(): readonly string[] {
    return this.stack.map((entry) => entry.label);
  }

  add(entry: CleanupEntry): () => void {
    if (entry.id && this.trackedIds.has(entry.id)) {
      return () => undefined;
    }
    this.cleaned = false;
    this.cleanupPromise = null;
    if (entry.id) {
      this.trackedIds.add(entry.id);
    }
    this.stack.push(entry);

    return () => {
      const idx = this.stack.indexOf(entry);
      if (idx !== -1) {
        this.stack.splice(idx, 1);
      }
      if (entry.id) {
        this.trackedIds.delete(entry.id);
      }
    };
  }

  register(label: string, restore: CleanupCallback, id?: string): () => void {
    return this.add({ label, restore, id });
  }

  registerStyle(styleEl: HTMLStyleElement, label = 'remove-injected-style'): () => void {
    return this.add({
      label,
      restore: () => {
        if (styleEl.isConnected) {
          styleEl.remove();
        }
      },
    });
  }

  registerHost(host: HTMLElement, label = 'remove-overlay-host'): () => void {
    return this.add({
      label,
      restore: () => {
        if (host.isConnected) {
          host.remove();
        }
      },
    });
  }

  hideElement(
    el: HTMLElement,
    mode: 'visibility' | 'display' = 'visibility',
    label = 'restore-hidden-element',
  ): () => void {
    const prevDisplay = el.style.getPropertyValue('display');
    const prevDisplayPrio = el.style.getPropertyPriority('display');
    const prevVis = el.style.getPropertyValue('visibility');
    const prevVisPrio = el.style.getPropertyPriority('visibility');
    const prevPe = el.style.getPropertyValue('pointer-events');
    const prevPePrio = el.style.getPropertyPriority('pointer-events');

    if (mode === 'display') {
      el.style.setProperty('display', 'none', 'important');
    } else {
      el.style.setProperty('visibility', 'hidden', 'important');
      el.style.setProperty('pointer-events', 'none', 'important');
    }

    const restore = (): void => {
      if (prevDisplay) {
        el.style.setProperty('display', prevDisplay, prevDisplayPrio);
      } else {
        el.style.removeProperty('display');
      }
      if (prevVis) {
        el.style.setProperty('visibility', prevVis, prevVisPrio);
      } else {
        el.style.removeProperty('visibility');
      }
      if (prevPe) {
        el.style.setProperty('pointer-events', prevPe, prevPePrio);
      } else {
        el.style.removeProperty('pointer-events');
      }
    };

    const removeEntry = this.add({ label, restore });
    return () => {
      removeEntry();
      restore();
    };
  }

  setOverflow(
    el: HTMLElement,
    overflow: string,
    overflowX?: string,
    overflowY?: string,
    label = 'restore-overflow',
  ): () => void {
    const prev = {
      overflow: el.style.getPropertyValue('overflow'),
      overflowPrio: el.style.getPropertyPriority('overflow'),
      x: el.style.getPropertyValue('overflow-x'),
      xPrio: el.style.getPropertyPriority('overflow-x'),
      y: el.style.getPropertyValue('overflow-y'),
      yPrio: el.style.getPropertyPriority('overflow-y'),
    };

    el.style.setProperty('overflow', overflow, 'important');
    if (overflowX !== undefined) {
      el.style.setProperty('overflow-x', overflowX, 'important');
    }
    if (overflowY !== undefined) {
      el.style.setProperty('overflow-y', overflowY, 'important');
    }

    const restore = (): void => {
      if (prev.overflow) {
        el.style.setProperty('overflow', prev.overflow, prev.overflowPrio);
      } else {
        el.style.removeProperty('overflow');
      }
      if (overflowX !== undefined) {
        if (prev.x) {
          el.style.setProperty('overflow-x', prev.x, prev.xPrio);
        } else {
          el.style.removeProperty('overflow-x');
        }
      }
      if (overflowY !== undefined) {
        if (prev.y) {
          el.style.setProperty('overflow-y', prev.y, prev.yPrio);
        } else {
          el.style.removeProperty('overflow-y');
        }
      }
    };

    const removeEntry = this.add({ label, restore });
    return () => {
      removeEntry();
      restore();
    };
  }

  freezeAnimations(doc: Document = document): () => void {
    const existing = doc.querySelector<HTMLStyleElement>(`style[${FREEZE_STYLE_ATTR}]`);
    if (existing) {
      return () => undefined;
    }

    const styleEl = doc.createElement('style');
    styleEl.setAttribute(FREEZE_STYLE_ATTR, 'true');
    styleEl.textContent = [
      '*, *::before, *::after {',
      '  animation-play-state: paused !important;',
      '  transition: none !important;',
      '  scroll-behavior: auto !important;',
      '  caret-color: transparent !important;',
      '}',
    ].join('\n');

    (doc.head ?? doc.documentElement).appendChild(styleEl);
    const removeEntry = this.add({
      id: 'psnap-freeze-animations',
      label: 'unfreeze-animations',
      restore: () => {
        if (styleEl.isConnected) {
          styleEl.remove();
        }
      },
    });

    return () => {
      removeEntry();
      if (styleEl.isConnected) {
        styleEl.remove();
      }
    };
  }

  saveScrollPosition(target: Window | Element, label = 'restore-scroll-position'): () => void {
    const saved = captureScrollPosition(target);
    return this.add({
      label,
      restore: () => {
        restoreScrollPosition(saved);
      },
    });
  }

  registerTimeout(timeoutMs: number, onTimeout: () => void | Promise<void>): () => void {
    const timer = setTimeout(
      () => {
        this.timers.delete(timer);
        void Promise.resolve(onTimeout());
      },
      Math.max(0, timeoutMs),
    );
    this.timers.add(timer);

    return () => {
      clearTimeout(timer);
      this.timers.delete(timer);
    };
  }

  private clearTimers(): void {
    for (const timer of this.timers) {
      clearTimeout(timer);
    }
    this.timers.clear();
  }

  async run(): Promise<CleanupResult> {
    if (this.cleanupPromise) {
      return this.cleanupPromise;
    }
    if (this.cleaned && this.stack.length === 0) {
      return { alreadyCleaned: true, executedCount: 0, errors: [] };
    }

    this.clearTimers();

    this.cleanupPromise = (async () => {
      const errors: CleanupError[] = [];
      let executedCount = 0;

      while (this.stack.length > 0) {
        const entry = this.stack.pop();
        if (!entry) break;
        if (entry.id) {
          this.trackedIds.delete(entry.id);
        }
        try {
          await entry.restore();
        } catch (error) {
          errors.push({ label: entry.label, error });
        }
        executedCount += 1;
      }

      this.cleaned = true;
      return { alreadyCleaned: false, executedCount, errors };
    })();

    try {
      return await this.cleanupPromise;
    } finally {
      if (this.cleaned) {
        this.cleanupPromise = null;
      }
    }
  }

  runSync(): CleanupResult {
    if (this.cleaned && this.stack.length === 0) {
      return { alreadyCleaned: true, executedCount: 0, errors: [] };
    }

    this.clearTimers();
    const errors: CleanupError[] = [];
    let executedCount = 0;

    while (this.stack.length > 0) {
      const entry = this.stack.pop();
      if (!entry) break;
      if (entry.id) {
        this.trackedIds.delete(entry.id);
      }
      try {
        void entry.restore();
      } catch (error) {
        errors.push({ label: entry.label, error });
      }
      executedCount += 1;
    }

    this.cleaned = true;
    this.cleanupPromise = null;
    return { alreadyCleaned: false, executedCount, errors };
  }

  reset(): void {
    this.clearTimers();
    this.stack.length = 0;
    this.trackedIds.clear();
    this.cleanupPromise = null;
    this.cleaned = false;
  }
}
