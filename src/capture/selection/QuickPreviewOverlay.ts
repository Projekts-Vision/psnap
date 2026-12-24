import type { CleanupManager } from '../cleanup/CleanupManager';
import {
  applyShadowStyles,
  createOverlayHost,
  hideHostForCapture,
  restoreHostAfterCapture,
} from './domUtils';
import {
  exportAnnotatedPng,
  mapClientToImageCoords,
  renderQuickPreviewFrame,
  type QuickPoint,
  type QuickPreviewAnnotation,
  type QuickPreviewTool,
} from './quickPreviewRenderer';
import { QUICK_PREVIEW_STYLES } from './quickPreviewStyles';
import { OVERLAY_ICONS } from './svgIcons';

export interface QuickPreviewOptions {
  readonly captureId: string;
  readonly assetId: string;
  readonly sourceDataUrl: string;
  readonly width?: number;
  readonly height?: number;
  readonly autoCopy?: boolean;
  readonly copiedToClipboard?: boolean;
  readonly filename?: string;
  readonly cleanup?: CleanupManager;
  readonly onCopyFallback?: (dataUrl: string) => Promise<{ copied: boolean; error?: string }>;
  readonly onDownload?: (payload: {
    captureId: string;
    dataUrl: string;
    filename: string;
  }) => Promise<void>;
  readonly onOpenStudio?: (payload: {
    captureId: string;
    assetId: string;
    annotations: readonly QuickPreviewAnnotation[];
  }) => Promise<void>;
}

const TOOL_ITEMS: readonly {
  id: QuickPreviewTool;
  label: string;
  key: string;
  icon: string;
}[] = [
  { id: 'draw', label: 'Draw', key: 'D', icon: OVERLAY_ICONS.pen },
  { id: 'rect', label: 'Rect', key: 'R', icon: OVERLAY_ICONS.rect },
  { id: 'arrow', label: 'Arrow', key: 'A', icon: OVERLAY_ICONS.arrow },
  { id: 'highlight', label: 'Highlight', key: 'H', icon: OVERLAY_ICONS.highlight },
  { id: 'blur', label: 'Blur', key: 'B', icon: OVERLAY_ICONS.blur },
];

const COLOR_SWATCHES = ['#F87171', '#FBBF24', '#34D399', '#B9A6FF', '#F4F4F8'] as const;
const STROKE_SIZES: readonly { id: 'S' | 'M' | 'L'; value: number }[] = [
  { id: 'S', value: 3 },
  { id: 'M', value: 6 },
  { id: 'L', value: 11 },
];

function createAnnotationId(): string {
  return `qp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

async function decodeImageToCanvas(dataUrl: string): Promise<HTMLCanvasElement> {
  const img = new Image();
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('Failed to load screenshot preview image.'));
    img.src = dataUrl;
  });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, img.naturalWidth || img.width);
  canvas.height = Math.max(1, img.naturalHeight || img.height);
  const ctx = canvas.getContext('2d');
  if (ctx) ctx.drawImage(img, 0, 0);
  return canvas;
}

async function writeBlobToClipboard(blob: Blob): Promise<boolean> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.clipboard?.write ||
    typeof ClipboardItem === 'undefined'
  ) {
    return false;
  }
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    return true;
  } catch {
    return false;
  }
}

export class QuickPreviewOverlay {
  private host: HTMLDivElement | null = null;
  private cardEl: HTMLDivElement | null = null;
  private canvasEl: HTMLCanvasElement | null = null;
  private baseCanvas: HTMLCanvasElement | null = null;
  private statusPillEl: HTMLButtonElement | null = null;
  private copyBtnEl: HTMLButtonElement | null = null;
  private undoBtnEl: HTMLButtonElement | null = null;
  private clearBtnEl: HTMLButtonElement | null = null;
  private toolButtons = new Map<QuickPreviewTool, HTMLButtonElement>();
  private swatchButtons = new Map<string, HTMLButtonElement>();
  private sizeButtons = new Map<number, HTMLButtonElement>();

  private options: QuickPreviewOptions | null = null;
  private activeTool: QuickPreviewTool = 'arrow';
  private activeColor: string = COLOR_SWATCHES[0];
  private activeStroke = STROKE_SIZES[1].value;
  private annotations: QuickPreviewAnnotation[] = [];
  private draft: QuickPreviewAnnotation | null = null;
  private dragStart: QuickPoint | null = null;
  private cardDrag: { dx: number; dy: number } | null = null;
  private copyFlashTimer: ReturnType<typeof setTimeout> | null = null;
  private unregisterHost: (() => void) | null = null;

  private readonly onKeyDownBound = (e: KeyboardEvent) => this.handleKeyDown(e);
  private readonly onWindowMoveBound = (e: PointerEvent) => this.handleCardMove(e);
  private readonly onWindowUpBound = () => this.handleCardUp();

  get isOpen(): boolean {
    return this.host !== null && this.host.isConnected;
  }

  async show(
    options: QuickPreviewOptions,
  ): Promise<{ copied: boolean; width: number; height: number }> {
    this.destroy();
    this.options = options;
    this.annotations = [];
    this.draft = null;
    this.activeTool = 'arrow';
    this.activeColor = COLOR_SWATCHES[0];
    this.activeStroke = STROKE_SIZES[1].value;

    const baseCanvas = await decodeImageToCanvas(options.sourceDataUrl);
    this.baseCanvas = baseCanvas;
    const imgW = options.width && options.width > 0 ? Math.round(options.width) : baseCanvas.width;
    const imgH =
      options.height && options.height > 0 ? Math.round(options.height) : baseCanvas.height;

    const { host, shadow } = createOverlayHost('quick-preview');
    host.style.setProperty('pointer-events', 'none', 'important');
    this.host = host;
    applyShadowStyles(shadow, QUICK_PREVIEW_STYLES);

    const card = this.buildCard(imgW, imgH);
    this.cardEl = card;
    shadow.appendChild(card);

    if (options.cleanup) {
      this.unregisterHost = options.cleanup.registerHost(host, 'remove-quick-preview');
    }

    window.addEventListener('keydown', this.onKeyDownBound, true);
    window.addEventListener('pointermove', this.onWindowMoveBound, true);
    window.addEventListener('pointerup', this.onWindowUpBound, true);

    this.renderCanvas();
    this.syncToolbarState();

    let copied = Boolean(options.copiedToClipboard);
    if (copied) {
      this.setClipboardStatus(true, 'Copied to clipboard');
    } else if (options.autoCopy !== false) {
      copied = await this.copyCurrent(false);
    } else {
      this.setClipboardStatus(false, 'Copy to clipboard');
    }

    return { copied, width: baseCanvas.width, height: baseCanvas.height };
  }

  async hideForCapture(): Promise<void> {
    await hideHostForCapture(this.host);
  }

  restoreAfterCapture(): void {
    restoreHostAfterCapture(this.host);
  }

  close(): void {
    this.destroy();
  }

  destroy(): void {
    window.removeEventListener('keydown', this.onKeyDownBound, true);
    window.removeEventListener('pointermove', this.onWindowMoveBound, true);
    window.removeEventListener('pointerup', this.onWindowUpBound, true);
    if (this.copyFlashTimer) {
      clearTimeout(this.copyFlashTimer);
      this.copyFlashTimer = null;
    }
    this.unregisterHost?.();
    this.unregisterHost = null;
    if (this.host?.isConnected) this.host.remove();
    if (this.canvasEl) {
      this.canvasEl.width = 0;
      this.canvasEl.height = 0;
    }
    if (this.baseCanvas) {
      this.baseCanvas.width = 0;
      this.baseCanvas.height = 0;
    }
    this.host = null;
    this.cardEl = null;
    this.canvasEl = null;
    this.baseCanvas = null;
    this.statusPillEl = null;
    this.copyBtnEl = null;
    this.undoBtnEl = null;
    this.clearBtnEl = null;
    this.toolButtons.clear();
    this.swatchButtons.clear();
    this.sizeButtons.clear();
    this.annotations = [];
    this.draft = null;
    this.dragStart = null;
    this.cardDrag = null;
    this.options = null;
  }

  private buildCard(width: number, height: number): HTMLDivElement {
    const card = document.createElement('div');
    card.className = 'preview-card';
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-label', 'P-Snap Quick Preview');

    const header = document.createElement('div');
    header.className = 'qp-header';
    header.addEventListener('pointerdown', (e) => {
      if ((e.target as HTMLElement).closest('button')) return;
      const rect = card.getBoundingClientRect();
      this.cardDrag = { dx: e.clientX - rect.left, dy: e.clientY - rect.top };
    });

    const brand = document.createElement('div');
    brand.className = 'qp-brand';
    const mark = document.createElement('span');
    mark.innerHTML = OVERLAY_ICONS.psnapMark;
    const title = document.createElement('span');
    title.className = 'qp-title';
    title.textContent = 'P-Snap Preview';
    const dims = document.createElement('span');
    dims.className = 'qp-dims';
    dims.textContent = `${width}×${height}`;
    brand.append(mark, title, dims);

    const headerRight = document.createElement('div');
    headerRight.className = 'qp-header-right';
    const pill = document.createElement('button');
    pill.type = 'button';
    pill.className = 'qp-status-pill';
    pill.setAttribute('data-copied', 'false');
    pill.setAttribute('aria-live', 'polite');
    pill.textContent = 'Copy to clipboard';
    pill.addEventListener('click', () => {
      void this.copyCurrent(true);
    });
    this.statusPillEl = pill;

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'qp-close';
    closeBtn.setAttribute('aria-label', 'Close quick preview');
    closeBtn.title = 'Close (Esc)';
    closeBtn.innerHTML = OVERLAY_ICONS.close;
    closeBtn.addEventListener('click', () => this.close());

    headerRight.append(pill, closeBtn);
    header.append(brand, headerRight);

    const stage = document.createElement('div');
    stage.className = 'qp-stage';
    const canvas = document.createElement('canvas');
    canvas.className = 'qp-canvas';
    canvas.setAttribute('aria-label', 'Screenshot annotation canvas');
    canvas.addEventListener('pointerdown', (e) => this.handleCanvasDown(e));
    canvas.addEventListener('pointermove', (e) => this.handleCanvasMove(e));
    canvas.addEventListener('pointerup', (e) => this.handleCanvasUp(e));
    canvas.addEventListener('pointercancel', () => this.handleCanvasCancel());
    this.canvasEl = canvas;
    stage.appendChild(canvas);

    const toolsBar = this.buildToolsBar();
    const footer = this.buildFooter();
    card.append(header, stage, toolsBar, footer);
    return card;
  }

  private buildToolsBar(): HTMLDivElement {
    const bar = document.createElement('div');
    bar.className = 'qp-tools';
    bar.setAttribute('role', 'toolbar');
    bar.setAttribute('aria-label', 'Quick annotation tools');

    const toolGroup = document.createElement('div');
    toolGroup.className = 'qp-tool-group';
    for (const item of TOOL_ITEMS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'qp-tool';
      btn.title = `${item.label} (${item.key})`;
      btn.setAttribute('aria-label', `${item.label} tool`);
      btn.setAttribute('aria-pressed', String(item.id === this.activeTool));
      btn.innerHTML = `${item.icon}<span>${item.label}</span>`;
      btn.addEventListener('click', () => {
        this.activeTool = item.id;
        this.syncToolbarState();
      });
      this.toolButtons.set(item.id, btn);
      toolGroup.appendChild(btn);
    }

    const styleGroup = document.createElement('div');
    styleGroup.className = 'qp-tool-group';
    for (const color of COLOR_SWATCHES) {
      const swatch = document.createElement('button');
      swatch.type = 'button';
      swatch.className = 'qp-swatch';
      swatch.style.background = color;
      swatch.setAttribute('aria-label', `Annotation color ${color}`);
      swatch.setAttribute('aria-pressed', String(color === this.activeColor));
      swatch.addEventListener('click', () => {
        this.activeColor = color;
        this.syncToolbarState();
      });
      this.swatchButtons.set(color, swatch);
      styleGroup.appendChild(swatch);
    }

    const div1 = document.createElement('span');
    div1.className = 'qp-divider';
    styleGroup.appendChild(div1);

    for (const size of STROKE_SIZES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'qp-size';
      btn.textContent = size.id;
      btn.setAttribute('aria-label', `Stroke size ${size.id}`);
      btn.setAttribute('aria-pressed', String(size.value === this.activeStroke));
      btn.addEventListener('click', () => {
        this.activeStroke = size.value;
        this.syncToolbarState();
      });
      this.sizeButtons.set(size.value, btn);
      styleGroup.appendChild(btn);
    }

    const div2 = document.createElement('span');
    div2.className = 'qp-divider';
    styleGroup.appendChild(div2);

    const undoBtn = document.createElement('button');
    undoBtn.type = 'button';
    undoBtn.className = 'qp-tool';
    undoBtn.title = 'Undo (Ctrl+Z)';
    undoBtn.setAttribute('aria-label', 'Undo last annotation');
    undoBtn.innerHTML = OVERLAY_ICONS.undo;
    undoBtn.addEventListener('click', () => this.undo());
    this.undoBtnEl = undoBtn;

    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'qp-tool';
    clearBtn.title = 'Clear annotations';
    clearBtn.setAttribute('aria-label', 'Clear all annotations');
    clearBtn.innerHTML = OVERLAY_ICONS.trash;
    clearBtn.addEventListener('click', () => {
      this.annotations = [];
      this.renderCanvas();
      this.syncToolbarState();
    });
    this.clearBtnEl = clearBtn;

    styleGroup.append(undoBtn, clearBtn);
    bar.append(toolGroup, styleGroup);
    return bar;
  }

  private buildFooter(): HTMLDivElement {
    const footer = document.createElement('div');
    footer.className = 'qp-footer';

    const left = document.createElement('div');
    left.className = 'qp-footer-left';

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'qp-action';
    copyBtn.innerHTML = `${OVERLAY_ICONS.copy}<span>Copy</span>`;
    copyBtn.addEventListener('click', () => {
      void this.copyCurrent(true);
    });
    this.copyBtnEl = copyBtn;

    const downloadBtn = document.createElement('button');
    downloadBtn.type = 'button';
    downloadBtn.className = 'qp-action';
    downloadBtn.innerHTML = `${OVERLAY_ICONS.download}<span>Download</span>`;
    downloadBtn.addEventListener('click', () => {
      void this.handleDownload();
    });
    left.append(copyBtn, downloadBtn);

    const right = document.createElement('div');
    right.className = 'qp-footer-right';
    const studioBtn = document.createElement('button');
    studioBtn.type = 'button';
    studioBtn.className = 'qp-action qp-action-primary';
    studioBtn.innerHTML = `${OVERLAY_ICONS.external}<span>Open in Studio</span>`;
    studioBtn.addEventListener('click', () => {
      void this.handleOpenStudio();
    });
    right.appendChild(studioBtn);

    footer.append(left, right);
    return footer;
  }

  private getStrokeScale(): number {
    if (!this.baseCanvas || !this.canvasEl) return 1;
    const rect = this.canvasEl.getBoundingClientRect();
    const displayW = Math.max(1, rect.width || this.baseCanvas.width);
    return Math.max(1, this.baseCanvas.width / displayW);
  }

  private pointerToImage(e: PointerEvent): QuickPoint | null {
    if (!this.canvasEl || !this.baseCanvas) return null;
    const rect = this.canvasEl.getBoundingClientRect();
    return mapClientToImageCoords(
      e.clientX,
      e.clientY,
      rect,
      this.baseCanvas.width,
      this.baseCanvas.height,
    );
  }

  private handleCanvasDown(e: PointerEvent): void {
    if (e.button !== 0 || !this.canvasEl) return;
    const pt = this.pointerToImage(e);
    if (!pt) return;
    this.canvasEl.setPointerCapture?.(e.pointerId);
    this.dragStart = pt;
    const scaledStroke = Math.min(
      100,
      Math.round(this.activeStroke * this.getStrokeScale() * 10) / 10,
    );

    if (this.activeTool === 'draw') {
      this.draft = {
        id: createAnnotationId(),
        tool: 'draw',
        color: this.activeColor,
        strokeWidth: scaledStroke,
        points: [pt],
      };
    } else if (this.activeTool === 'highlight') {
      this.draft = {
        id: createAnnotationId(),
        tool: 'highlight',
        color: this.activeColor,
        strokeWidth: Math.min(200, Math.round(scaledStroke * 3.2 * 10) / 10),
        points: [pt],
      };
    } else if (this.activeTool === 'rect') {
      this.draft = {
        id: createAnnotationId(),
        tool: 'rect',
        color: this.activeColor,
        strokeWidth: scaledStroke,
        x: pt.x,
        y: pt.y,
        width: 0,
        height: 0,
      };
    } else if (this.activeTool === 'arrow') {
      this.draft = {
        id: createAnnotationId(),
        tool: 'arrow',
        color: this.activeColor,
        strokeWidth: scaledStroke,
        x1: pt.x,
        y1: pt.y,
        x2: pt.x,
        y2: pt.y,
      };
    } else {
      this.draft = {
        id: createAnnotationId(),
        tool: 'blur',
        intensity: Math.min(100, Math.max(8, Math.round(12 * this.getStrokeScale()))),
        x: pt.x,
        y: pt.y,
        width: 0,
        height: 0,
      };
    }
    this.renderCanvas();
  }

  private handleCanvasMove(e: PointerEvent): void {
    if (!this.draft || !this.dragStart) return;
    const pt = this.pointerToImage(e);
    if (!pt) return;
    const s = this.dragStart;
    if (this.draft.tool === 'draw' || this.draft.tool === 'highlight') {
      this.draft = { ...this.draft, points: [...this.draft.points, pt] };
    } else if (this.draft.tool === 'rect' || this.draft.tool === 'blur') {
      this.draft = {
        ...this.draft,
        x: Math.min(s.x, pt.x),
        y: Math.min(s.y, pt.y),
        width: Math.abs(pt.x - s.x),
        height: Math.abs(pt.y - s.y),
      };
    } else if (this.draft.tool === 'arrow') {
      this.draft = { ...this.draft, x2: pt.x, y2: pt.y };
    }
    this.renderCanvas();
  }

  private handleCanvasUp(e: PointerEvent): void {
    if (!this.draft) return;
    if (this.canvasEl?.hasPointerCapture?.(e.pointerId)) {
      this.canvasEl.releasePointerCapture(e.pointerId);
    }
    const item = this.draft;
    this.draft = null;
    this.dragStart = null;
    const valid =
      item.tool === 'draw' || item.tool === 'highlight'
        ? item.points.length >= 1
        : item.tool === 'arrow'
          ? Math.hypot(item.x2 - item.x1, item.y2 - item.y1) >= 4
          : item.width >= 4 && item.height >= 4;
    if (valid) {
      this.annotations.push(item);
    }
    this.renderCanvas();
    this.syncToolbarState();
  }

  private handleCanvasCancel(): void {
    this.draft = null;
    this.dragStart = null;
    this.renderCanvas();
  }

  private handleCardMove(e: PointerEvent): void {
    if (!this.cardDrag || !this.cardEl) return;
    const rect = this.cardEl.getBoundingClientRect();
    const left = Math.max(
      8,
      Math.min(window.innerWidth - rect.width - 8, e.clientX - this.cardDrag.dx),
    );
    const top = Math.max(
      8,
      Math.min(window.innerHeight - rect.height - 8, e.clientY - this.cardDrag.dy),
    );
    this.cardEl.style.left = `${Math.round(left)}px`;
    this.cardEl.style.top = `${Math.round(top)}px`;
    this.cardEl.style.bottom = 'auto';
  }

  private handleCardUp(): void {
    this.cardDrag = null;
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      this.close();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      this.undo();
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const lower = e.key.toLowerCase();
    const match = TOOL_ITEMS.find((t) => t.key.toLowerCase() === lower);
    if (match) {
      this.activeTool = match.id;
      this.syncToolbarState();
    }
  }

  private undo(): void {
    if (this.annotations.length === 0) return;
    this.annotations.pop();
    this.renderCanvas();
    this.syncToolbarState();
  }

  private renderCanvas(): void {
    if (!this.canvasEl || !this.baseCanvas) return;
    renderQuickPreviewFrame(this.canvasEl, this.baseCanvas, this.annotations, this.draft);
  }

  private syncToolbarState(): void {
    for (const [id, btn] of this.toolButtons) {
      btn.setAttribute('aria-pressed', String(id === this.activeTool));
    }
    for (const [color, btn] of this.swatchButtons) {
      btn.setAttribute('aria-pressed', String(color === this.activeColor));
    }
    for (const [size, btn] of this.sizeButtons) {
      btn.setAttribute('aria-pressed', String(size === this.activeStroke));
    }
    const empty = this.annotations.length === 0;
    if (this.undoBtnEl) this.undoBtnEl.disabled = empty;
    if (this.clearBtnEl) this.clearBtnEl.disabled = empty;
  }

  private setClipboardStatus(copied: boolean, text: string): void {
    if (!this.statusPillEl) return;
    this.statusPillEl.setAttribute('data-copied', String(copied));
    this.statusPillEl.textContent = text;
  }

  private async copyCurrent(flashButton: boolean): Promise<boolean> {
    if (!this.baseCanvas || !this.options) return false;
    try {
      const { blob, dataUrl } = await exportAnnotatedPng(this.baseCanvas, this.annotations);
      let ok = await writeBlobToClipboard(blob);
      if (!ok && this.options.onCopyFallback) {
        const res = await this.options.onCopyFallback(dataUrl);
        ok = res.copied;
      }
      this.setClipboardStatus(ok, ok ? 'Copied to clipboard' : 'Click Copy');
      if (ok && flashButton && this.copyBtnEl) {
        const btn = this.copyBtnEl;
        btn.innerHTML = `${OVERLAY_ICONS.check}<span>Copied</span>`;
        if (this.copyFlashTimer) clearTimeout(this.copyFlashTimer);
        this.copyFlashTimer = setTimeout(() => {
          if (btn.isConnected) btn.innerHTML = `${OVERLAY_ICONS.copy}<span>Copy</span>`;
        }, 1600);
      }
      return ok;
    } catch {
      this.setClipboardStatus(false, 'Click Copy');
      return false;
    }
  }

  private async handleDownload(): Promise<void> {
    if (!this.baseCanvas || !this.options) return;
    const { dataUrl } = await exportAnnotatedPng(this.baseCanvas, this.annotations);
    const filename = this.options.filename ?? `p-snap-${this.options.captureId}.png`;
    if (this.options.onDownload) {
      await this.options.onDownload({ captureId: this.options.captureId, dataUrl, filename });
      return;
    }
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
  }

  private async handleOpenStudio(): Promise<void> {
    if (!this.options) return;
    const payload = {
      captureId: this.options.captureId,
      assetId: this.options.assetId,
      annotations: [...this.annotations],
    };
    const handler = this.options.onOpenStudio;
    if (handler) {
      await handler(payload);
    }
    this.close();
  }
}
