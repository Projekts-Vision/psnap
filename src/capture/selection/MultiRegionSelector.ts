import type { CleanupManager } from '../cleanup/CleanupManager';
import { clampRectToViewport, normalizeRect, type Rect } from './geometry';
import { applyOverlayRect, OverlaySession } from './OverlaySession';
import { SHARED_OVERLAY_BASE_CSS } from './overlayStyles';
import { OVERLAY_ICONS } from './svgIcons';

export interface MultiRegionOptions {
  readonly maxRegions?: number;
  readonly cleanup?: CleanupManager;
  readonly signal?: AbortSignal;
}

export interface MultiRegionResult {
  readonly regions: readonly Rect[];
  readonly devicePixelRatio: number;
  readonly mode: 'separate' | 'studio';
}

const MULTI_STYLES = `${SHARED_OVERLAY_BASE_CSS}
.root {
  position: fixed;
  inset: 0;
  background: rgba(5, 5, 7, 0.28);
  cursor: crosshair;
  user-select: none;
  outline: none;
}
.region {
  position: fixed;
  border: 1.5px solid #B9A6FF;
  background: rgba(185, 166, 255, 0.12);
  box-shadow: 0 0 0 1px rgba(5, 5, 7, 0.7), 0 0 12px rgba(185, 166, 255, 0.22);
  pointer-events: auto;
}
.draft {
  position: fixed;
  border: 1.5px dashed #EFE6FF;
  background: rgba(185, 166, 255, 0.16);
  pointer-events: none;
  display: none;
}
.badge {
  position: absolute;
  top: -12px;
  left: -1px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 22px;
  padding: 0 6px;
  border-radius: 6px;
  background: #0c0c11;
  border: 1px solid #B9A6FF;
  color: #F4F4F8;
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.remove-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: #9A9AAE;
  cursor: pointer;
  padding: 0;
}
.remove-btn:hover { background: rgba(248, 113, 113, 0.22); color: #F87171; }
.count { font-size: 12px; font-weight: 600; color: #C6C6D6; padding: 0 6px; font-variant-numeric: tabular-nums; }
`;

export class MultiRegionSelector {
  private readonly session = new OverlaySession<MultiRegionResult>();
  private regionsLayer: HTMLDivElement | null = null;
  private draftEl: HTMLDivElement | null = null;
  private countEl: HTMLSpanElement | null = null;
  private clearBtn: HTMLButtonElement | null = null;
  private confirmBtn: HTMLButtonElement | null = null;
  private regions: Rect[] = [];
  private anchor: { x: number; y: number } | null = null;
  private draftRect: Rect | null = null;
  private maxRegions = 20;

  private readonly onKeyDownBound = (e: KeyboardEvent) => this.handleKeyDown(e);
  private readonly onPointerMoveBound = (e: PointerEvent) => this.handlePointerMove(e);
  private readonly onPointerUpBound = () => this.handlePointerUp();

  async select(options: MultiRegionOptions = {}): Promise<MultiRegionResult | null> {
    if (options.signal?.aborted) return null;
    this.maxRegions = options.maxRegions ?? 20;
    this.regions = [];

    const { shadow } = this.session.mount({
      id: 'multi-region',
      styles: MULTI_STYLES,
      cleanup: options.cleanup,
      cleanupLabel: 'remove-multi-region',
      onTeardown: () => this.unbindListeners(),
    });

    const root = document.createElement('div');
    root.className = 'root';
    root.tabIndex = 0;
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-label', 'Multi-region capture selector');

    this.regionsLayer = document.createElement('div');
    this.draftEl = document.createElement('div');
    this.draftEl.className = 'draft';

    const toolbar = document.createElement('div');
    toolbar.className = 'toolbar toolbar-bottom';
    toolbar.setAttribute('role', 'toolbar');
    toolbar.addEventListener('pointerdown', (e) => e.stopPropagation());

    this.countEl = document.createElement('span');
    this.countEl.className = 'count';

    this.clearBtn = document.createElement('button');
    this.clearBtn.type = 'button';
    this.clearBtn.className = 'btn';
    this.clearBtn.innerHTML = `${OVERLAY_ICONS.trash}<span>Clear</span>`;
    this.clearBtn.addEventListener('click', () => {
      this.regions = [];
      this.render();
    });

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn';
    cancelBtn.innerHTML = `${OVERLAY_ICONS.close}<span>Cancel</span>`;
    cancelBtn.addEventListener('click', () => this.cancel());

    this.confirmBtn = document.createElement('button');
    this.confirmBtn.type = 'button';
    this.confirmBtn.className = 'btn btn-primary';
    this.confirmBtn.addEventListener('click', () => this.confirm('separate'));

    toolbar.append(this.countEl, this.clearBtn, cancelBtn, this.confirmBtn);
    root.append(this.regionsLayer, this.draftEl, toolbar);
    shadow.appendChild(root);

    root.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || this.regions.length >= this.maxRegions) return;
      this.anchor = { x: e.clientX, y: e.clientY };
      this.draftRect = { x: e.clientX, y: e.clientY, width: 0, height: 0 };
    });
    window.addEventListener('pointermove', this.onPointerMoveBound, true);
    window.addEventListener('pointerup', this.onPointerUpBound, true);
    window.addEventListener('keydown', this.onKeyDownBound, true);

    root.focus({ preventScroll: true });
    this.render();
    return this.session.awaitResult(options.signal);
  }

  async hideForCapture(): Promise<void> {
    await this.session.hideForCapture();
  }

  restoreAfterCapture(): void {
    this.session.restoreAfterCapture();
  }

  confirm(mode: 'separate' | 'studio' = 'separate'): void {
    if (this.regions.length === 0) return;
    const regions = this.regions.map((r) => ({
      x: Math.round(r.x),
      y: Math.round(r.y),
      width: Math.round(r.width),
      height: Math.round(r.height),
    }));
    this.session.finish({ regions, devicePixelRatio: window.devicePixelRatio || 1, mode });
  }

  cancel(): void {
    this.session.cancel();
  }

  destroy(): void {
    this.session.destroy();
  }

  private unbindListeners(): void {
    window.removeEventListener('pointermove', this.onPointerMoveBound, true);
    window.removeEventListener('pointerup', this.onPointerUpBound, true);
    window.removeEventListener('keydown', this.onKeyDownBound, true);
    this.anchor = null;
    this.draftRect = null;
  }

  private handlePointerMove(e: PointerEvent): void {
    if (!this.anchor || !this.draftEl) return;
    const rect = clampRectToViewport(
      normalizeRect(this.anchor.x, this.anchor.y, e.clientX, e.clientY),
      { width: window.innerWidth, height: window.innerHeight },
    );
    this.draftRect = rect;
    this.draftEl.style.display = 'block';
    applyOverlayRect(this.draftEl, rect.x, rect.y, rect.width, rect.height);
  }

  private handlePointerUp(): void {
    if (!this.anchor) return;
    const rect = this.draftRect;
    this.anchor = null;
    this.draftRect = null;
    if (this.draftEl) this.draftEl.style.display = 'none';
    if (rect && rect.width >= 6 && rect.height >= 6) {
      this.regions.push(rect);
      this.render();
    }
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (e.key === 'Escape') {
      e.preventDefault();
      this.cancel();
    } else if (e.key === 'Enter' && this.regions.length > 0) {
      e.preventDefault();
      this.confirm('separate');
    } else if ((e.key === 'Backspace' || e.key === 'Delete') && this.regions.length > 0) {
      e.preventDefault();
      this.regions.pop();
      this.render();
    }
  }

  private render(): void {
    if (this.regionsLayer) {
      this.regionsLayer.textContent = '';
      this.regions.forEach((r, index) => {
        const box = document.createElement('div');
        box.className = 'region';
        applyOverlayRect(box, r.x, r.y, r.width, r.height);

        const badge = document.createElement('span');
        badge.className = 'badge';
        const label = document.createElement('span');
        label.textContent = `${index + 1} · ${Math.round(r.width)}×${Math.round(r.height)}`;

        const rm = document.createElement('button');
        rm.type = 'button';
        rm.className = 'remove-btn';
        rm.setAttribute('aria-label', `Remove region ${index + 1}`);
        rm.innerHTML = OVERLAY_ICONS.close;
        rm.addEventListener('pointerdown', (e) => e.stopPropagation());
        rm.addEventListener('click', (e) => {
          e.stopPropagation();
          this.regions.splice(index, 1);
          this.render();
        });

        badge.append(label, rm);
        box.appendChild(badge);
        this.regionsLayer?.appendChild(box);
      });
    }
    const n = this.regions.length;
    if (this.countEl) this.countEl.textContent = `${n} region${n === 1 ? '' : 's'}`;
    if (this.clearBtn) this.clearBtn.disabled = n === 0;
    if (this.confirmBtn) {
      this.confirmBtn.disabled = n === 0;
      this.confirmBtn.innerHTML = `${OVERLAY_ICONS.check}<span>Capture all (${n})</span>`;
    }
  }
}
