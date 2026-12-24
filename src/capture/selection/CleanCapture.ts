import type { CleanupManager } from '../cleanup/CleanupManager';
import { buildUniqueSelector, formatElementLabel, isOverlayNode } from './domUtils';
import { applyOverlayRect, OverlaySession } from './OverlaySession';
import { SHARED_OVERLAY_BASE_CSS } from './overlayStyles';
import { OVERLAY_ICONS } from './svgIcons';

export interface CleanCaptureApplyOptions {
  readonly hiddenSelectors: readonly string[];
  readonly freezeAnimations?: boolean;
  readonly cleanup: CleanupManager;
}

export interface CleanCaptureApplyResult {
  readonly hiddenCount: number;
  readonly matchedSelectors: readonly string[];
  readonly invalidSelectors: readonly string[];
  readonly animationsFrozen: boolean;
}

export interface CleanCaptureInteractiveResult {
  readonly hiddenSelectors: readonly string[];
  readonly hiddenCount: number;
  readonly animationsFrozen: boolean;
}

interface HiddenRecord {
  readonly selector: string;
  readonly label: string;
  readonly restore: () => void;
}

const CLEAN_STYLES = `${SHARED_OVERLAY_BASE_CSS}
.highlight {
  position: fixed;
  pointer-events: none;
  border: 1.5px dashed #FBBF24;
  background: rgba(251, 191, 36, 0.14);
  display: none;
}
.tag {
  position: fixed;
  padding: 4px 8px;
  border-radius: 6px;
  background: #0c0c11;
  border: 1px solid rgba(251, 191, 36, 0.55);
  color: #F4F4F8;
  font-size: 11px;
  pointer-events: none;
  display: none;
  white-space: nowrap;
}
.status {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  font-weight: 600;
  color: #EFE6FF;
  padding: 0 6px;
  font-variant-numeric: tabular-nums;
}
`;

/**
 * Applies selector-based temporary hiding and optional animation freeze via CleanupManager.
 * Never bypasses auth or access controls — operates strictly on user-approved DOM hiding.
 */
export function applyCleanCapture(options: CleanCaptureApplyOptions): CleanCaptureApplyResult {
  const matchedSelectors: string[] = [];
  const invalidSelectors: string[] = [];
  let hiddenCount = 0;

  for (const selector of options.hiddenSelectors) {
    const trimmed = selector.trim();
    if (!trimmed) continue;
    try {
      const nodes = document.querySelectorAll(trimmed);
      if (nodes.length > 0) {
        matchedSelectors.push(trimmed);
      }
      for (const node of Array.from(nodes)) {
        if (node instanceof HTMLElement && !isOverlayNode(node)) {
          options.cleanup.hideElement(node, 'display', `clean-hide:${trimmed}`);
          hiddenCount += 1;
        }
      }
    } catch {
      invalidSelectors.push(trimmed);
    }
  }

  let animationsFrozen = false;
  if (options.freezeAnimations) {
    options.cleanup.freezeAnimations(document);
    animationsFrozen = true;
  }

  return {
    hiddenCount,
    matchedSelectors,
    invalidSelectors,
    animationsFrozen,
  };
}

export class CleanCaptureController {
  private readonly session = new OverlaySession<CleanCaptureInteractiveResult>();
  private highlightEl: HTMLDivElement | null = null;
  private tagEl: HTMLDivElement | null = null;
  private statusEl: HTMLSpanElement | null = null;
  private undoBtn: HTMLButtonElement | null = null;
  private freezeBtn: HTMLButtonElement | null = null;

  private readonly history: HiddenRecord[] = [];
  private unfreeze: (() => void) | null = null;
  private animationsFrozen = false;
  private hoveredEl: HTMLElement | null = null;
  private cleanup: CleanupManager | null = null;

  private readonly onMoveBound = (e: MouseEvent) => this.handleMove(e);
  private readonly onClickBound = (e: MouseEvent) => this.handleClick(e);
  private readonly onKeyDownBound = (e: KeyboardEvent) => this.handleKeyDown(e);

  getHiddenSelectors(): string[] {
    return this.history.map((item) => item.selector);
  }

  async startInteractive(
    cleanup: CleanupManager,
    options: { freezeAnimations?: boolean; signal?: AbortSignal } = {},
  ): Promise<CleanCaptureInteractiveResult | null> {
    if (options.signal?.aborted) return null;
    this.cleanup = cleanup;
    this.history.length = 0;
    this.animationsFrozen = false;
    if (options.freezeAnimations) this.toggleFreeze();

    const { shadow } = this.session.mount({
      id: 'clean-capture',
      styles: CLEAN_STYLES,
      cleanup,
      cleanupLabel: 'remove-clean-capture-overlay',
      pointerEventsNone: true,
      onTeardown: () => this.unbindListeners(),
    });

    this.highlightEl = document.createElement('div');
    this.highlightEl.className = 'highlight';
    this.tagEl = document.createElement('div');
    this.tagEl.className = 'tag';

    const toolbar = document.createElement('div');
    toolbar.className = 'toolbar toolbar-bottom';
    toolbar.setAttribute('role', 'toolbar');
    toolbar.setAttribute('aria-label', 'Clean Capture controls');

    this.statusEl = document.createElement('span');
    this.statusEl.className = 'status';

    this.freezeBtn = document.createElement('button');
    this.freezeBtn.type = 'button';
    this.freezeBtn.className = 'btn';
    this.freezeBtn.setAttribute('aria-pressed', String(this.animationsFrozen));
    this.freezeBtn.innerHTML = `${OVERLAY_ICONS.pause}<span>Freeze motion</span>`;
    this.freezeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleFreeze();
      this.renderStatus();
    });

    this.undoBtn = document.createElement('button');
    this.undoBtn.type = 'button';
    this.undoBtn.className = 'btn';
    this.undoBtn.innerHTML = `${OVERLAY_ICONS.undo}<span>Undo</span>`;
    this.undoBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.undoLast();
    });

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn';
    cancelBtn.innerHTML = `${OVERLAY_ICONS.close}<span>Restore &amp; Cancel</span>`;
    cancelBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.cancelAndRestore();
    });

    const doneBtn = document.createElement('button');
    doneBtn.type = 'button';
    doneBtn.className = 'btn btn-primary';
    doneBtn.innerHTML = `${OVERLAY_ICONS.check}<span>Done</span>`;
    doneBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.finish();
    });

    toolbar.append(this.statusEl, this.freezeBtn, this.undoBtn, cancelBtn, doneBtn);
    shadow.append(this.highlightEl, this.tagEl, toolbar);

    document.addEventListener('mousemove', this.onMoveBound, true);
    document.addEventListener('click', this.onClickBound, true);
    document.addEventListener('keydown', this.onKeyDownBound, true);
    this.renderStatus();
    return this.session.awaitResult(options.signal, () => this.cancelAndRestore());
  }

  undoLast(): void {
    this.history.pop()?.restore();
    this.renderStatus();
  }

  toggleFreeze(): void {
    if (!this.cleanup) return;
    if (this.animationsFrozen) {
      this.unfreeze?.();
      this.unfreeze = null;
      this.animationsFrozen = false;
    } else {
      this.unfreeze = this.cleanup.freezeAnimations(document);
      this.animationsFrozen = true;
    }
    this.freezeBtn?.setAttribute('aria-pressed', String(this.animationsFrozen));
  }

  async hideForCapture(): Promise<void> {
    await this.session.hideForCapture();
  }

  restoreAfterCapture(): void {
    this.session.restoreAfterCapture();
  }

  finish(): void {
    this.session.finish({
      hiddenSelectors: this.getHiddenSelectors(),
      hiddenCount: this.history.length,
      animationsFrozen: this.animationsFrozen,
    });
  }

  cancelAndRestore(): void {
    while (this.history.length > 0) this.history.pop()?.restore();
    this.unfreeze?.();
    this.unfreeze = null;
    this.animationsFrozen = false;
    this.session.cancel();
  }

  private unbindListeners(): void {
    document.removeEventListener('mousemove', this.onMoveBound, true);
    document.removeEventListener('click', this.onClickBound, true);
    document.removeEventListener('keydown', this.onKeyDownBound, true);
    this.hoveredEl = null;
  }

  private handleMove(e: MouseEvent): void {
    if (isOverlayNode(e.target)) {
      if (this.highlightEl) this.highlightEl.style.display = 'none';
      if (this.tagEl) this.tagEl.style.display = 'none';
      return;
    }
    const el = document.elementFromPoint(e.clientX, e.clientY);
    if (
      !(el instanceof HTMLElement) ||
      isOverlayNode(el) ||
      el.tagName === 'HTML' ||
      el.tagName === 'BODY'
    ) {
      this.hoveredEl = null;
      if (this.highlightEl) this.highlightEl.style.display = 'none';
      if (this.tagEl) this.tagEl.style.display = 'none';
      return;
    }
    this.hoveredEl = el;
    const r = el.getBoundingClientRect();
    if (this.highlightEl) {
      this.highlightEl.style.display = 'block';
      applyOverlayRect(this.highlightEl, r.left, r.top, r.width, r.height);
    }
    if (this.tagEl) {
      this.tagEl.style.display = 'block';
      this.tagEl.textContent = `Hide ${formatElementLabel(el)}`;
      this.tagEl.style.left = `${Math.max(8, Math.min(window.innerWidth - 220, r.left))}px`;
      this.tagEl.style.top = `${r.top > 32 ? r.top - 26 : r.top + 8}px`;
    }
  }

  private handleClick(e: MouseEvent): void {
    if (isOverlayNode(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
    const el = this.hoveredEl;
    if (!el || !this.cleanup) return;
    const selector = buildUniqueSelector(el);
    const label = formatElementLabel(el);
    const restore = this.cleanup.hideElement(el, 'display', `clean-hide:${selector}`);
    this.history.push({ selector, label, restore });
    this.hoveredEl = null;
    if (this.highlightEl) this.highlightEl.style.display = 'none';
    if (this.tagEl) this.tagEl.style.display = 'none';
    this.renderStatus();
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (e.key === 'Escape') {
      e.preventDefault();
      this.cancelAndRestore();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      this.finish();
    } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      this.undoLast();
    }
  }

  private renderStatus(): void {
    if (this.statusEl) {
      this.statusEl.innerHTML = `${OVERLAY_ICONS.eyeOff}<span>${this.history.length} hidden</span>`;
    }
    if (this.undoBtn) {
      this.undoBtn.disabled = this.history.length === 0;
    }
  }
}
