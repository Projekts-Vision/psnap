import type { CleanupManager } from '../cleanup/CleanupManager';
import {
  applyShadowStyles,
  collectViewportSnapTargets,
  createOverlayHost,
  hideHostForCapture,
  restoreHostAfterCapture,
} from './domUtils';
import {
  clampRectToViewport,
  constrainAspectRatio,
  formatDimensions,
  nudgeRect,
  resizeRectByHandle,
  snapCoordinate,
  snapRectMove,
  type AspectRatioLock,
  type Rect,
  type ResizeHandle,
  type SnapTargets,
} from './geometry';
import { SHADOW_OVERLAY_STYLES } from './shadowOverlayStyles';
import { OVERLAY_ICONS } from './svgIcons';

export interface ShadowOverlayOptions {
  readonly initialRect?: Rect;
  readonly aspectRatio?: AspectRatioLock;
  readonly showRulers?: boolean;
  readonly showCrosshairs?: boolean;
  readonly snapEnabled?: boolean;
  readonly sourceBitmap?: ImageBitmap | HTMLCanvasElement | null;
  readonly cleanup?: CleanupManager;
  readonly signal?: AbortSignal;
}

export interface ShadowOverlaySelection {
  readonly rect: Rect;
  readonly cssDimensions: { width: number; height: number };
  readonly pixelDimensions: { width: number; height: number };
  readonly devicePixelRatio: number;
  readonly aspectRatio: AspectRatioLock;
}

type DragState =
  | { kind: 'none' }
  | { kind: 'draw'; anchorX: number; anchorY: number }
  | { kind: 'move'; startX: number; startY: number; startRect: Rect }
  | { kind: 'resize'; handle: ResizeHandle; startX: number; startY: number; startRect: Rect };

const HANDLES: readonly ResizeHandle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
const RATIO_OPTIONS: readonly { value: AspectRatioLock; label: string }[] = [
  { value: 'free', label: 'Free' },
  { value: '16:9', label: '16:9' },
  { value: '4:3', label: '4:3' },
  { value: '1:1', label: '1:1' },
  { value: '9:16', label: '9:16' },
];

function drawRuler(
  canvas: HTMLCanvasElement,
  orientation: 'horizontal' | 'vertical',
  activeStart: number,
  activeLen: number,
): void {
  const dpr = window.devicePixelRatio || 1;
  const cssW = orientation === 'horizontal' ? window.innerWidth : 20;
  const cssH = orientation === 'horizontal' ? 20 : window.innerHeight - 20;
  canvas.width = Math.max(1, Math.round(cssW * dpr));
  canvas.height = Math.max(1, Math.round(cssH * dpr));
  canvas.style.width = `${cssW}px`;
  canvas.style.height = `${cssH}px`;

  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);

  if (activeLen > 0) {
    ctx.fillStyle = 'rgba(185, 166, 255, 0.22)';
    if (orientation === 'horizontal') {
      ctx.fillRect(activeStart, 0, activeLen, cssH);
    } else {
      ctx.fillRect(0, activeStart - 20, cssW, activeLen);
    }
  }

  ctx.strokeStyle = 'rgba(198, 198, 214, 0.35)';
  ctx.fillStyle = '#9A9AAE';
  ctx.font = '9px system-ui, sans-serif';
  ctx.lineWidth = 1;

  const max = orientation === 'horizontal' ? cssW : cssH;
  for (let pos = 0; pos <= max; pos += 10) {
    const isMajor = pos % 100 === 0;
    const isMid = pos % 50 === 0;
    const tickLen = isMajor ? 11 : isMid ? 7 : 4;
    const offsetPos = orientation === 'vertical' ? pos + 20 : pos;

    ctx.beginPath();
    if (orientation === 'horizontal') {
      ctx.moveTo(pos + 0.5, cssH);
      ctx.lineTo(pos + 0.5, cssH - tickLen);
    } else {
      ctx.moveTo(cssW, pos + 0.5);
      ctx.lineTo(cssW - tickLen, pos + 0.5);
    }
    ctx.stroke();

    if (isMajor && pos > 0) {
      if (orientation === 'horizontal') {
        ctx.fillText(String(offsetPos), pos + 3, 10);
      } else {
        ctx.save();
        ctx.translate(9, pos + 3);
        ctx.rotate(-Math.PI / 2);
        ctx.fillText(String(offsetPos), 0, 0);
        ctx.restore();
      }
    }
  }
}

export class ShadowOverlay {
  private host: HTMLDivElement | null = null;
  private shadow: ShadowRoot | null = null;
  private rootEl: HTMLDivElement | null = null;
  private selectionEl: HTMLDivElement | null = null;
  private dimEls: HTMLDivElement[] = [];
  private dimFullEl: HTMLDivElement | null = null;
  private dimPillEl: HTMLDivElement | null = null;
  private crosshairX: HTMLDivElement | null = null;
  private crosshairY: HTMLDivElement | null = null;
  private guideX: HTMLDivElement | null = null;
  private guideY: HTMLDivElement | null = null;
  private rulerTop: HTMLCanvasElement | null = null;
  private rulerLeft: HTMLCanvasElement | null = null;
  private magnifierEl: HTMLDivElement | null = null;
  private magnifierCanvas: HTMLCanvasElement | null = null;
  private magCoordsEl: HTMLSpanElement | null = null;
  private magHexEl: HTMLSpanElement | null = null;
  private magSwatchEl: HTMLSpanElement | null = null;
  private toolbarEl: HTMLDivElement | null = null;
  private hintBarEl: HTMLDivElement | null = null;
  private confirmBtn: HTMLButtonElement | null = null;
  private widthInput: HTMLInputElement | null = null;
  private heightInput: HTMLInputElement | null = null;
  private sampleCanvas: HTMLCanvasElement | null = null;
  private sampleCtx: CanvasRenderingContext2D | null = null;

  private rect: Rect | null = null;
  private drag: DragState = { kind: 'none' };
  private aspectRatio: AspectRatioLock = 'free';
  private showRulers = true;
  private showCrosshairs = true;
  private snapEnabled = true;
  private snapTargets: SnapTargets = { vertical: [], horizontal: [] };
  private sourceBitmap: ImageBitmap | HTMLCanvasElement | null = null;
  private unregisterHost: (() => void) | null = null;
  private resolveSelection: ((value: ShadowOverlaySelection | null) => void) | null = null;
  private activeAbortSignal: AbortSignal | undefined;
  private abortHandler: (() => void) | null = null;

  private readonly onPointerDownBound = (e: PointerEvent) => this.handlePointerDown(e);
  private readonly onPointerMoveBound = (e: PointerEvent) => this.handlePointerMove(e);
  private readonly onPointerUpBound = () => this.handlePointerUp();
  private readonly onKeyDownBound = (e: KeyboardEvent) => this.handleKeyDown(e);
  private readonly onResizeBound = () => this.render();

  async select(options: ShadowOverlayOptions = {}): Promise<ShadowOverlaySelection | null> {
    this.destroy();

    if (options.signal?.aborted) return null;

    this.aspectRatio = options.aspectRatio ?? 'free';
    this.showRulers = options.showRulers ?? true;
    this.showCrosshairs = options.showCrosshairs ?? true;
    this.snapEnabled = options.snapEnabled ?? true;
    this.sourceBitmap = options.sourceBitmap ?? null;
    this.rect = options.initialRect
      ? clampRectToViewport(options.initialRect, {
          width: window.innerWidth,
          height: window.innerHeight,
        })
      : null;
    this.snapTargets = collectViewportSnapTargets();
    this.prepareSampleCanvas();
    this.mount();

    if (options.cleanup && this.host) {
      this.unregisterHost = options.cleanup.registerHost(this.host, 'remove-shadow-overlay');
    }

    return new Promise<ShadowOverlaySelection | null>((resolve) => {
      this.resolveSelection = resolve;
      this.activeAbortSignal = options.signal;
      if (options.signal) {
        this.abortHandler = () => this.cancel();
        options.signal.addEventListener('abort', this.abortHandler, { once: true });
      }
      this.rootEl?.focus({ preventScroll: true });
      this.render();
    });
  }

  async hideForCapture(): Promise<void> {
    await hideHostForCapture(this.host);
  }

  restoreAfterCapture(): void {
    restoreHostAfterCapture(this.host);
  }

  confirm(): void {
    if (!this.rect || this.rect.width < 2 || this.rect.height < 2) return;
    const dpr = window.devicePixelRatio || 1;
    const finalRect: Rect = {
      x: Math.round(this.rect.x),
      y: Math.round(this.rect.y),
      width: Math.round(this.rect.width),
      height: Math.round(this.rect.height),
    };
    const resolver = this.resolveSelection;
    this.resolveSelection = null;
    this.destroy();
    resolver?.({
      rect: finalRect,
      cssDimensions: { width: finalRect.width, height: finalRect.height },
      pixelDimensions: {
        width: Math.round(finalRect.width * dpr),
        height: Math.round(finalRect.height * dpr),
      },
      devicePixelRatio: dpr,
      aspectRatio: this.aspectRatio,
    });
  }

  cancel(): void {
    const resolver = this.resolveSelection;
    this.resolveSelection = null;
    this.destroy();
    resolver?.(null);
  }

  destroy(): void {
    window.removeEventListener('pointermove', this.onPointerMoveBound, true);
    window.removeEventListener('pointerup', this.onPointerUpBound, true);
    window.removeEventListener('keydown', this.onKeyDownBound, true);
    window.removeEventListener('resize', this.onResizeBound);
    if (this.activeAbortSignal && this.abortHandler) {
      this.activeAbortSignal.removeEventListener('abort', this.abortHandler);
    }
    this.activeAbortSignal = undefined;
    this.abortHandler = null;
    this.unregisterHost?.();
    this.unregisterHost = null;
    if (this.host?.isConnected) this.host.remove();
    this.host = null;
    this.shadow = null;
    if (this.sampleCanvas) {
      this.sampleCanvas.width = 0;
      this.sampleCanvas.height = 0;
    }
    this.sampleCanvas = null;
    this.sampleCtx = null;
    this.sourceBitmap = null;
    this.drag = { kind: 'none' };
  }

  private prepareSampleCanvas(): void {
    if (!this.sourceBitmap) return;
    const canvas = document.createElement('canvas');
    canvas.width = this.sourceBitmap.width;
    canvas.height = this.sourceBitmap.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    ctx.drawImage(this.sourceBitmap, 0, 0);
    this.sampleCanvas = canvas;
    this.sampleCtx = ctx;
  }

  private mount(): void {
    const { host, shadow } = createOverlayHost('region');
    this.host = host;
    this.shadow = shadow;

    applyShadowStyles(shadow, SHADOW_OVERLAY_STYLES);

    const root = document.createElement('div');
    root.className = 'root';
    root.tabIndex = 0;
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-label', 'Screen region selection overlay');

    this.dimFullEl = document.createElement('div');
    this.dimFullEl.className = 'dim dim-full';

    this.dimEls = [0, 1, 2, 3].map(() => {
      const d = document.createElement('div');
      d.className = 'dim';
      return d;
    });

    this.crosshairX = document.createElement('div');
    this.crosshairX.className = 'crosshair-x';
    this.crosshairY = document.createElement('div');
    this.crosshairY.className = 'crosshair-y';

    this.guideX = document.createElement('div');
    this.guideX.className = 'guide-x';
    this.guideY = document.createElement('div');
    this.guideY.className = 'guide-y';

    this.rulerTop = document.createElement('canvas');
    this.rulerTop.className = 'ruler ruler-top';
    this.rulerLeft = document.createElement('canvas');
    this.rulerLeft.className = 'ruler ruler-left';

    this.selectionEl = document.createElement('div');
    this.selectionEl.className = 'selection';
    this.selectionEl.style.display = 'none';
    for (const handle of HANDLES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `handle handle-${handle}`;
      btn.dataset.handle = handle;
      btn.setAttribute('aria-label', `Resize ${handle.toUpperCase()} handle`);
      btn.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        if (!this.rect) return;
        this.drag = {
          kind: 'resize',
          handle,
          startX: e.clientX,
          startY: e.clientY,
          startRect: { ...this.rect },
        };
      });
      this.selectionEl.appendChild(btn);
    }

    this.dimPillEl = document.createElement('div');
    this.dimPillEl.className = 'dim-pill';
    this.dimPillEl.style.display = 'none';

    this.hintBarEl = document.createElement('div');
    this.hintBarEl.className = 'hint-bar';
    this.hintBarEl.textContent =
      'Drag to select region · Arrows nudge · Shift+Arrows 10px · Esc cancel';

    this.magnifierEl = this.buildMagnifier();
    this.toolbarEl = this.buildToolbar();

    root.append(
      this.dimFullEl,
      ...this.dimEls,
      this.crosshairX,
      this.crosshairY,
      this.guideX,
      this.guideY,
      this.selectionEl,
      this.rulerTop,
      this.rulerLeft,
      this.dimPillEl,
      this.hintBarEl,
      this.magnifierEl,
      this.toolbarEl,
    );

    shadow.append(root);
    this.rootEl = root;

    root.addEventListener('pointerdown', this.onPointerDownBound);
    window.addEventListener('pointermove', this.onPointerMoveBound, true);
    window.addEventListener('pointerup', this.onPointerUpBound, true);
    window.addEventListener('keydown', this.onKeyDownBound, true);
    window.addEventListener('resize', this.onResizeBound);
  }

  private buildMagnifier(): HTMLDivElement {
    const wrap = document.createElement('div');
    wrap.className = 'magnifier';
    const canvas = document.createElement('canvas');
    canvas.width = 112;
    canvas.height = 112;
    const meta = document.createElement('div');
    meta.className = 'mag-meta';
    const swatch = document.createElement('span');
    swatch.className = 'mag-swatch';
    const hex = document.createElement('span');
    hex.textContent = 'Live';
    const coords = document.createElement('span');
    coords.textContent = '0, 0';
    meta.append(swatch, hex, coords);
    wrap.append(canvas, meta);
    this.magnifierCanvas = canvas;
    this.magSwatchEl = swatch;
    this.magHexEl = hex;
    this.magCoordsEl = coords;
    return wrap;
  }

  private buildToolbar(): HTMLDivElement {
    const bar = document.createElement('div');
    bar.className = 'toolbar';
    bar.setAttribute('role', 'toolbar');
    bar.setAttribute('aria-label', 'Region capture controls');
    bar.addEventListener('pointerdown', (e) => e.stopPropagation());

    const ratioSel = document.createElement('select');
    ratioSel.className = 'select';
    ratioSel.setAttribute('aria-label', 'Aspect ratio lock');
    for (const opt of RATIO_OPTIONS) {
      const el = document.createElement('option');
      el.value = opt.value;
      el.textContent = opt.label;
      el.selected = opt.value === this.aspectRatio;
      ratioSel.appendChild(el);
    }
    ratioSel.addEventListener('change', () => {
      this.aspectRatio = ratioSel.value as AspectRatioLock;
      if (this.rect && this.aspectRatio !== 'free') {
        this.rect = clampRectToViewport(
          constrainAspectRatio(
            this.rect.x,
            this.rect.y,
            this.rect.x + this.rect.width,
            this.rect.y + this.rect.height,
            this.aspectRatio,
          ),
          { width: window.innerWidth, height: window.innerHeight },
        );
        this.render();
      }
    });

    const numGroup = document.createElement('div');
    numGroup.className = 'num-group';
    this.widthInput = this.createNumInput('W', (val) => {
      if (!this.rect) return;
      this.rect = clampRectToViewport(
        { ...this.rect, width: Math.max(2, val) },
        { width: window.innerWidth, height: window.innerHeight },
      );
      this.render();
    });
    this.heightInput = this.createNumInput('H', (val) => {
      if (!this.rect) return;
      this.rect = clampRectToViewport(
        { ...this.rect, height: Math.max(2, val) },
        { width: window.innerWidth, height: window.innerHeight },
      );
      this.render();
    });
    const wLabel = document.createElement('span');
    wLabel.textContent = 'W';
    const hLabel = document.createElement('span');
    hLabel.textContent = 'H';
    numGroup.append(wLabel, this.widthInput, hLabel, this.heightInput);

    const rulerBtn = this.createToggleBtn(
      OVERLAY_ICONS.ruler,
      'Toggle pixel rulers',
      this.showRulers,
      (on) => {
        this.showRulers = on;
        this.render();
      },
    );
    const crossBtn = this.createToggleBtn(
      OVERLAY_ICONS.crosshair,
      'Toggle crosshairs',
      this.showCrosshairs,
      (on) => {
        this.showCrosshairs = on;
        this.render();
      },
    );
    const snapBtn = this.createToggleBtn(
      OVERLAY_ICONS.magnet,
      'Toggle edge snapping',
      this.snapEnabled,
      (on) => {
        this.snapEnabled = on;
      },
    );

    const divider = document.createElement('span');
    divider.className = 'divider';

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn';
    cancelBtn.setAttribute('aria-label', 'Cancel selection');
    cancelBtn.title = 'Cancel (Esc)';
    cancelBtn.innerHTML = OVERLAY_ICONS.close;
    cancelBtn.addEventListener('click', () => this.cancel());

    const confirmBtn = document.createElement('button');
    confirmBtn.type = 'button';
    confirmBtn.className = 'btn btn-primary';
    confirmBtn.innerHTML = `${OVERLAY_ICONS.check}<span>Capture</span>`;
    confirmBtn.title = 'Confirm selection (Enter)';
    confirmBtn.addEventListener('click', () => this.confirm());
    this.confirmBtn = confirmBtn;

    bar.append(
      ratioSel,
      numGroup,
      divider,
      rulerBtn,
      crossBtn,
      snapBtn,
      divider.cloneNode(),
      cancelBtn,
      confirmBtn,
    );
    return bar;
  }

  private createNumInput(label: string, onApply: (val: number) => void): HTMLInputElement {
    const input = document.createElement('input');
    input.type = 'number';
    input.min = '2';
    input.step = '1';
    input.className = 'num-input';
    input.setAttribute(
      'aria-label',
      `Selection ${label === 'W' ? 'width' : 'height'} in CSS pixels`,
    );
    input.addEventListener('change', () => {
      const val = Number.parseFloat(input.value);
      if (Number.isFinite(val)) onApply(val);
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.stopPropagation();
        const val = Number.parseFloat(input.value);
        if (Number.isFinite(val)) onApply(val);
      }
    });
    return input;
  }

  private createToggleBtn(
    icon: string,
    label: string,
    initial: boolean,
    onToggle: (active: boolean) => void,
  ): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn';
    btn.innerHTML = icon;
    btn.title = label;
    btn.setAttribute('aria-label', label);
    btn.setAttribute('aria-pressed', String(initial));
    btn.addEventListener('click', () => {
      const next = btn.getAttribute('aria-pressed') !== 'true';
      btn.setAttribute('aria-pressed', String(next));
      onToggle(next);
    });
    return btn;
  }

  private handlePointerDown(e: PointerEvent): void {
    if (e.button !== 0) return;
    if (e.target === this.selectionEl && this.rect) {
      this.drag = {
        kind: 'move',
        startX: e.clientX,
        startY: e.clientY,
        startRect: { ...this.rect },
      };
      return;
    }

    const ax = this.snapEnabled
      ? snapCoordinate(e.clientX, this.snapTargets.vertical).value
      : e.clientX;
    const ay = this.snapEnabled
      ? snapCoordinate(e.clientY, this.snapTargets.horizontal).value
      : e.clientY;
    this.drag = { kind: 'draw', anchorX: ax, anchorY: ay };
    this.rect = { x: ax, y: ay, width: 0, height: 0 };
    this.render();
  }

  private handlePointerMove(e: PointerEvent): void {
    const x = e.clientX;
    const y = e.clientY;
    const bounds = { width: window.innerWidth, height: window.innerHeight };

    this.updateCrosshairAndMagnifier(x, y);
    this.hideSnapGuides();

    if (this.drag.kind === 'draw') {
      let cx = x;
      let cy = y;
      if (this.snapEnabled) {
        const sx = snapCoordinate(x, this.snapTargets.vertical);
        const sy = snapCoordinate(y, this.snapTargets.horizontal);
        cx = sx.value;
        cy = sy.value;
        this.showSnapGuides(sx.guide, sy.guide);
      }
      this.rect = clampRectToViewport(
        constrainAspectRatio(this.drag.anchorX, this.drag.anchorY, cx, cy, this.aspectRatio),
        bounds,
      );
      this.render();
    } else if (this.drag.kind === 'move') {
      const next: Rect = {
        ...this.drag.startRect,
        x: this.drag.startRect.x + (x - this.drag.startX),
        y: this.drag.startRect.y + (y - this.drag.startY),
      };
      if (this.snapEnabled) {
        const snapped = snapRectMove(next, this.snapTargets);
        this.rect = clampRectToViewport(snapped.rect, bounds);
        this.showSnapGuides(snapped.guideX, snapped.guideY);
      } else {
        this.rect = clampRectToViewport(next, bounds);
      }
      this.render();
    } else if (this.drag.kind === 'resize') {
      this.rect = resizeRectByHandle(
        this.drag.startRect,
        this.drag.handle,
        x - this.drag.startX,
        y - this.drag.startY,
        this.aspectRatio,
        bounds,
      );
      this.render();
    }
  }

  private handlePointerUp(): void {
    this.drag = { kind: 'none' };
    this.hideSnapGuides();
    if (this.rect && (this.rect.width < 2 || this.rect.height < 2)) {
      this.rect = null;
    }
    this.render();
  }

  private handleKeyDown(e: KeyboardEvent): void {
    const target = e.target;
    const isInput = target instanceof HTMLInputElement || target instanceof HTMLSelectElement;

    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      this.cancel();
      return;
    }
    if (e.key === 'Enter' && !isInput) {
      e.preventDefault();
      e.stopPropagation();
      this.confirm();
      return;
    }
    if (isInput || !this.rect) return;

    const step = e.shiftKey ? 10 : 1;
    const bounds = { width: window.innerWidth, height: window.innerHeight };
    let dx = 0;
    let dy = 0;
    if (e.key === 'ArrowLeft') dx = -step;
    else if (e.key === 'ArrowRight') dx = step;
    else if (e.key === 'ArrowUp') dy = -step;
    else if (e.key === 'ArrowDown') dy = step;
    else return;

    e.preventDefault();
    e.stopPropagation();
    this.rect = nudgeRect(this.rect, dx, dy, bounds);
    this.render();
  }

  private showSnapGuides(gx?: number, gy?: number): void {
    if (this.guideX) {
      this.guideX.style.display = gx !== undefined ? 'block' : 'none';
      if (gx !== undefined) this.guideX.style.left = `${Math.round(gx)}px`;
    }
    if (this.guideY) {
      this.guideY.style.display = gy !== undefined ? 'block' : 'none';
      if (gy !== undefined) this.guideY.style.top = `${Math.round(gy)}px`;
    }
  }

  private hideSnapGuides(): void {
    if (this.guideX) this.guideX.style.display = 'none';
    if (this.guideY) this.guideY.style.display = 'none';
  }

  private updateCrosshairAndMagnifier(x: number, y: number): void {
    if (this.crosshairX) {
      this.crosshairX.style.display = this.showCrosshairs ? 'block' : 'none';
      this.crosshairX.style.top = `${Math.round(y)}px`;
    }
    if (this.crosshairY) {
      this.crosshairY.style.display = this.showCrosshairs ? 'block' : 'none';
      this.crosshairY.style.left = `${Math.round(x)}px`;
    }

    if (!this.magnifierEl || !this.magnifierCanvas) return;
    const ctx = this.magnifierCanvas.getContext('2d');
    if (!ctx) return;

    const showMag =
      this.drag.kind === 'none' || this.drag.kind === 'draw' || this.drag.kind === 'resize';
    this.magnifierEl.style.display = showMag ? 'block' : 'none';
    if (!showMag) return;

    const magW = 124;
    const magH = 148;
    const left = x + 22 + magW > window.innerWidth ? x - magW - 18 : x + 22;
    const top = y + 22 + magH > window.innerHeight ? y - magH - 18 : y + 22;
    this.magnifierEl.style.left = `${Math.max(8, Math.round(left))}px`;
    this.magnifierEl.style.top = `${Math.max(28, Math.round(top))}px`;

    const size = 112;
    const cells = 15;
    const cell = size / cells;
    ctx.clearRect(0, 0, size, size);

    if (this.sampleCanvas && this.sampleCtx) {
      const sxRatio = this.sampleCanvas.width / Math.max(1, window.innerWidth);
      const syRatio = this.sampleCanvas.height / Math.max(1, window.innerHeight);
      const sx = Math.round(x * sxRatio) - Math.floor(cells / 2);
      const sy = Math.round(y * syRatio) - Math.floor(cells / 2);
      ctx.imageSmoothingEnabled = false;
      ctx.fillStyle = '#050507';
      ctx.fillRect(0, 0, size, size);
      ctx.drawImage(this.sampleCanvas, sx, sy, cells, cells, 0, 0, size, size);

      const px = Math.min(this.sampleCanvas.width - 1, Math.max(0, Math.round(x * sxRatio)));
      const py = Math.min(this.sampleCanvas.height - 1, Math.max(0, Math.round(y * syRatio)));
      const data = this.sampleCtx.getImageData(px, py, 1, 1).data;
      const hex =
        `#${[data[0] ?? 0, data[1] ?? 0, data[2] ?? 0].map((v) => v.toString(16).padStart(2, '0')).join('')}`.toUpperCase();
      if (this.magHexEl) this.magHexEl.textContent = hex;
      if (this.magSwatchEl) this.magSwatchEl.style.background = hex;
    } else {
      ctx.fillStyle = '#0c0c11';
      ctx.fillRect(0, 0, size, size);
      if (this.magHexEl) this.magHexEl.textContent = 'GRID';
      if (this.magSwatchEl) this.magSwatchEl.style.background = 'transparent';
    }

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 0.5;
    for (let i = 1; i < cells; i += 1) {
      const p = i * cell;
      ctx.beginPath();
      ctx.moveTo(p, 0);
      ctx.lineTo(p, size);
      ctx.moveTo(0, p);
      ctx.lineTo(size, p);
      ctx.stroke();
    }

    const mid = Math.floor(cells / 2) * cell;
    ctx.strokeStyle = '#B9A6FF';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(mid, mid, cell, cell);
    if (this.magCoordsEl) this.magCoordsEl.textContent = `${Math.round(x)}, ${Math.round(y)}`;
  }

  private render(): void {
    const r = this.rect;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const dpr = window.devicePixelRatio || 1;

    if (this.rulerTop && this.rulerLeft) {
      this.rulerTop.style.display = this.showRulers ? 'block' : 'none';
      this.rulerLeft.style.display = this.showRulers ? 'block' : 'none';
      if (this.showRulers) {
        drawRuler(this.rulerTop, 'horizontal', r?.x ?? 0, r?.width ?? 0);
        drawRuler(this.rulerLeft, 'vertical', r?.y ?? 0, r?.height ?? 0);
      }
    }

    if (!r || r.width < 1 || r.height < 1) {
      if (this.dimFullEl) this.dimFullEl.style.display = 'block';
      for (const d of this.dimEls) d.style.display = 'none';
      if (this.selectionEl) this.selectionEl.style.display = 'none';
      if (this.dimPillEl) this.dimPillEl.style.display = 'none';
      if (this.hintBarEl) this.hintBarEl.style.display = 'block';
      if (this.confirmBtn) this.confirmBtn.disabled = true;
      if (this.toolbarEl) {
        this.toolbarEl.style.left = `${Math.max(12, Math.round((vw - 440) / 2))}px`;
        this.toolbarEl.style.top = `${Math.max(28, vh - 56)}px`;
      }
      return;
    }

    if (this.dimFullEl) this.dimFullEl.style.display = 'none';
    if (this.hintBarEl) this.hintBarEl.style.display = 'none';
    if (this.confirmBtn) this.confirmBtn.disabled = r.width < 2 || r.height < 2;

    const [topDim, bottomDim, leftDim, rightDim] = this.dimEls;
    const applyDim = (
      el: HTMLDivElement | undefined,
      x: number,
      y: number,
      w: number,
      h: number,
    ) => {
      if (!el) return;
      el.style.display = w > 0 && h > 0 ? 'block' : 'none';
      el.style.left = `${x}px`;
      el.style.top = `${y}px`;
      el.style.width = `${w}px`;
      el.style.height = `${h}px`;
    };
    applyDim(topDim, 0, 0, vw, r.y);
    applyDim(bottomDim, 0, r.y + r.height, vw, Math.max(0, vh - (r.y + r.height)));
    applyDim(leftDim, 0, r.y, r.x, r.height);
    applyDim(rightDim, r.x + r.width, r.y, Math.max(0, vw - (r.x + r.width)), r.height);

    if (this.selectionEl) {
      this.selectionEl.style.display = 'block';
      this.selectionEl.style.left = `${r.x}px`;
      this.selectionEl.style.top = `${r.y}px`;
      this.selectionEl.style.width = `${r.width}px`;
      this.selectionEl.style.height = `${r.height}px`;
    }

    if (this.dimPillEl) {
      const dims = formatDimensions(r, dpr);
      this.dimPillEl.innerHTML = `<span>${dims.css}</span><span class="dim-pill-px">${dims.px}</span>`;
      this.dimPillEl.style.display = 'inline-flex';
      const pillTop = r.y > 52 ? r.y - 28 : Math.min(vh - 32, r.y + 8);
      const pillLeft = Math.max(24, Math.min(vw - 160, r.x));
      this.dimPillEl.style.left = `${pillLeft}px`;
      this.dimPillEl.style.top = `${pillTop}px`;
    }

    if (this.widthInput && document.activeElement !== this.widthInput) {
      this.widthInput.value = String(Math.round(r.width));
    }
    if (this.heightInput && document.activeElement !== this.heightInput) {
      this.heightInput.value = String(Math.round(r.height));
    }

    if (this.toolbarEl) {
      const barW = Math.min(vw - 24, 520);
      const left = Math.max(24, Math.min(vw - barW - 12, r.x));
      const belowTop = r.y + r.height + 10;
      const top = belowTop + 46 <= vh ? belowTop : r.y - 52 >= 24 ? r.y - 52 : vh - 56;
      this.toolbarEl.style.left = `${Math.round(left)}px`;
      this.toolbarEl.style.top = `${Math.round(top)}px`;
    }
  }
}
