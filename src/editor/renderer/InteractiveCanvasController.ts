import type { StudioDocument } from '@/domain/documents';
import { getSelectionBounds } from '@/editor/document';
import type { AssetRegistry, LayerTransform2D, Point2D, Rect2D } from '@/editor/layers';
import { renderOverlayChrome, type OverlayChromeState } from './OverlayChromeRenderer';
import { renderDocument, type ViewportTransform } from './SceneRenderer';
import type { SnapGuideLine } from './SnapEngine';

export interface InteractiveCanvasOptions {
  document: StudioDocument;
  assets?: AssetRegistry;
  textures?: AssetRegistry;
  backgroundColor?: string;
  /** Optional alias for backgroundColor (resolved from CSS --surface-app when omitted). */
  stageBackground?: string;
  showRulers?: boolean;
  showGuides?: boolean;
  minZoom?: number;
  maxZoom?: number;
  onViewportChange?: (viewport: ViewportTransform) => void;
  onRenderFrame?: (ctx: CanvasRenderingContext2D, viewport: ViewportTransform) => void;
}

const MIN_ZOOM_DEFAULT = 0.05;
const MAX_ZOOM_DEFAULT = 16;

function resolveThemeStageBackground(): string {
  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    const raw = window
      .getComputedStyle(document.documentElement)
      .getPropertyValue('--surface-app')
      .trim();
    if (raw) return raw;
  }
  return '#050507';
}

/**
 * Mounts onto an HTMLCanvasElement to drive a DPR-scaled, rAF-throttled 60 FPS Studio canvas
 * with cursor-anchored wheel zoom, space+drag panning, zoomToFit, and zoomToSelection.
 */
export class InteractiveCanvasController {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private doc: StudioDocument;
  private assets: AssetRegistry;
  private textures?: AssetRegistry;
  private backgroundColor: string;
  private showRulers: boolean;
  private showGuides: boolean;
  private minZoom: number;
  private maxZoom: number;
  private viewport: ViewportTransform = { panX: 0, panY: 0, zoom: 1 };
  private cssWidth = 0;
  private cssHeight = 0;
  private dpr = 1;

  private selectedIds: string[] = [];
  private hoveredId: string | null = null;
  private snapGuides: SnapGuideLine[] = [];
  private marqueeRect: Rect2D | null = null;

  private rafId: number | null = null;
  private dirty = true;
  private disposed = false;
  private spaceHeld = false;
  private panMode = false;
  private isPanning = false;
  private lastPanPoint: Point2D | null = null;
  private needsInitialFit = false;

  // Cached DPR-aware artboard raster invalidated on doc/assets/guides/fonts changes for smooth 60 FPS pan/zoom
  private artboardCache: HTMLCanvasElement | null = null;
  private artboardCacheDirty = true;
  private artboardCacheScale = 1;

  private readonly onViewportChange?: (viewport: ViewportTransform) => void;
  private readonly onRenderFrame?: (
    ctx: CanvasRenderingContext2D,
    viewport: ViewportTransform,
  ) => void;
  private resizeObserver: ResizeObserver | null = null;

  constructor(canvas: HTMLCanvasElement, options: InteractiveCanvasOptions) {
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Could not acquire 2D rendering context for InteractiveCanvasController.');
    }
    this.canvas = canvas;
    this.ctx = ctx;
    this.doc = options.document;
    this.assets = options.assets ?? {};
    this.textures = options.textures;
    this.backgroundColor =
      options.stageBackground ?? options.backgroundColor ?? resolveThemeStageBackground();
    this.showRulers = options.showRulers ?? false;
    this.showGuides = options.showGuides ?? true;
    this.minZoom = options.minZoom ?? MIN_ZOOM_DEFAULT;
    this.maxZoom = options.maxZoom ?? MAX_ZOOM_DEFAULT;
    this.onViewportChange = options.onViewportChange;
    this.onRenderFrame = options.onRenderFrame;

    const initialRect = this.canvas.getBoundingClientRect();
    const initialW = Math.round(initialRect.width || this.canvas.clientWidth || 0);
    const initialH = Math.round(initialRect.height || this.canvas.clientHeight || 0);
    this.syncSize();
    this.bindEvents();
    if (initialW > 0 && initialH > 0) {
      this.zoomToFit();
    } else {
      this.needsInitialFit = true;
    }
  }

  private handleFontsLoaded = (): void => {
    this.artboardCacheDirty = true;
    this.requestRender();
  };

  private handleWindowBlur = (): void => {
    this.spaceHeld = false;
    this.isPanning = false;
    this.lastPanPoint = null;
  };

  private bindEvents(): void {
    this.canvas.addEventListener('wheel', this.handleWheel, { passive: false });
    this.canvas.addEventListener('pointerdown', this.handlePointerDown);
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);
    window.addEventListener('pointercancel', this.handleWindowBlur);
    window.addEventListener('blur', this.handleWindowBlur);
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);

    if (typeof document !== 'undefined' && document.fonts) {
      document.fonts.addEventListener?.('loadingdone', this.handleFontsLoaded);
      void document.fonts.ready.then(() => {
        if (!this.disposed) this.handleFontsLoaded();
      });
    }

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver((entries) => {
        const prev = entries[0]?.contentRect;
        this.syncSize();
        if (this.needsInitialFit && prev && prev.width > 0 && prev.height > 0) {
          this.needsInitialFit = false;
          this.zoomToFit();
          return;
        }
        this.requestRender();
      });
      this.resizeObserver.observe(this.canvas);
    }
  }

  private syncSize(): void {
    const rect = this.canvas.getBoundingClientRect();
    const width = Math.max(1, Math.round(rect.width || this.canvas.clientWidth || 1));
    const height = Math.max(1, Math.round(rect.height || this.canvas.clientHeight || 1));
    const dpr = Math.max(1, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);

    if (width !== this.cssWidth || height !== this.cssHeight || dpr !== this.dpr) {
      this.cssWidth = width;
      this.cssHeight = height;
      this.dpr = dpr;
      this.canvas.width = Math.round(width * dpr);
      this.canvas.height = Math.round(height * dpr);
    }
  }

  private handleWheel = (e: WheelEvent): void => {
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) {
      const rect = this.canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const factor = Math.exp(-e.deltaY * 0.0022);
      this.zoomAroundScreenPoint(sx, sy, this.viewport.zoom * factor);
    } else {
      this.setViewport({
        panX: this.viewport.panX - e.deltaX,
        panY: this.viewport.panY - e.deltaY,
        zoom: this.viewport.zoom,
      });
    }
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (e.code === 'Space' && !this.isTypingTarget(e.target)) {
      this.spaceHeld = true;
    }
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    if (e.code === 'Space') {
      this.spaceHeld = false;
      this.isPanning = false;
      this.lastPanPoint = null;
    }
  };

  private handlePointerDown = (e: PointerEvent): void => {
    if (this.spaceHeld || this.panMode || e.button === 1) {
      this.isPanning = true;
      this.lastPanPoint = { x: e.clientX, y: e.clientY };
      e.preventDefault();
    }
  };

  private handlePointerMove = (e: PointerEvent): void => {
    if (!this.isPanning || !this.lastPanPoint) return;
    const dx = e.clientX - this.lastPanPoint.x;
    const dy = e.clientY - this.lastPanPoint.y;
    this.lastPanPoint = { x: e.clientX, y: e.clientY };
    this.setViewport({
      panX: this.viewport.panX + dx,
      panY: this.viewport.panY + dy,
      zoom: this.viewport.zoom,
    });
  };

  private handlePointerUp = (): void => {
    this.isPanning = false;
    this.lastPanPoint = null;
  };

  private isTypingTarget(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    const tag = target.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
  }

  public setPanMode(enabled: boolean): void {
    this.panMode = enabled;
    if (!enabled && !this.spaceHeld) {
      this.isPanning = false;
      this.lastPanPoint = null;
    }
  }

  public isSpacePanning(): boolean {
    return this.spaceHeld || this.panMode || this.isPanning;
  }

  public getViewport(): ViewportTransform {
    return { ...this.viewport };
  }

  public setViewport(next: ViewportTransform): void {
    const zoom = Math.max(this.minZoom, Math.min(this.maxZoom, next.zoom));
    this.viewport = { panX: next.panX, panY: next.panY, zoom };
    this.onViewportChange?.(this.getViewport());
    this.requestRender();
  }

  public zoomAroundScreenPoint(screenX: number, screenY: number, targetZoom: number): void {
    const clampedZoom = Math.max(this.minZoom, Math.min(this.maxZoom, targetZoom));
    const worldX = (screenX - this.viewport.panX) / this.viewport.zoom;
    const worldY = (screenY - this.viewport.panY) / this.viewport.zoom;
    this.setViewport({
      zoom: clampedZoom,
      panX: screenX - worldX * clampedZoom,
      panY: screenY - worldY * clampedZoom,
    });
  }

  public zoomToPercent(percent: number): void {
    this.zoomAroundScreenPoint(this.cssWidth / 2, this.cssHeight / 2, percent / 100);
  }

  public zoomToRect(rect: Rect2D, paddingPx = 48): void {
    const availW = Math.max(1, this.cssWidth - paddingPx * 2);
    const availH = Math.max(1, this.cssHeight - paddingPx * 2);
    const zoom = Math.max(
      this.minZoom,
      Math.min(this.maxZoom, availW / Math.max(1, rect.width), availH / Math.max(1, rect.height)),
    );
    this.setViewport({
      zoom,
      panX: (this.cssWidth - rect.width * zoom) / 2 - rect.x * zoom,
      panY: (this.cssHeight - rect.height * zoom) / 2 - rect.y * zoom,
    });
  }

  public zoomToFit(paddingPx = 48): void {
    this.zoomToRect(
      { x: 0, y: 0, width: this.doc.canvas.width, height: this.doc.canvas.height },
      paddingPx,
    );
  }

  public zoomToSelection(paddingPx = 64): void {
    const bounds = getSelectionBounds(this.doc, this.selectedIds);
    if (!bounds) {
      this.zoomToFit(paddingPx);
      return;
    }
    this.zoomToRect(bounds, paddingPx);
  }

  public screenToWorld(clientX: number, clientY: number): Point2D {
    const rect = this.canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    return {
      x: (sx - this.viewport.panX) / this.viewport.zoom,
      y: (sy - this.viewport.panY) / this.viewport.zoom,
    };
  }

  public setDocument(doc: StudioDocument): void {
    this.doc = doc;
    this.artboardCacheDirty = true;
    this.requestRender();
  }

  public setAssets(assets: AssetRegistry, textures?: AssetRegistry): void {
    this.assets = assets;
    if (textures !== undefined) this.textures = textures;
    this.artboardCacheDirty = true;
    this.requestRender();
  }

  public setOverlayState(state: {
    selectedIds?: readonly string[];
    hoveredId?: string | null;
    snapGuides?: readonly SnapGuideLine[];
    marqueeRect?: Rect2D | null;
    showRulers?: boolean;
    showGuides?: boolean;
    backgroundColor?: string;
  }): void {
    if (state.selectedIds !== undefined) this.selectedIds = [...state.selectedIds];
    if (state.hoveredId !== undefined) this.hoveredId = state.hoveredId;
    if (state.snapGuides !== undefined) this.snapGuides = [...state.snapGuides];
    if (state.marqueeRect !== undefined) this.marqueeRect = state.marqueeRect;
    if (state.showRulers !== undefined) this.showRulers = state.showRulers;
    if (state.showGuides !== undefined && state.showGuides !== this.showGuides) {
      this.showGuides = state.showGuides;
      this.artboardCacheDirty = true;
    }
    if (state.backgroundColor !== undefined) this.backgroundColor = state.backgroundColor;
    this.requestRender();
  }

  public requestRender(): void {
    if (this.disposed) return;
    this.dirty = true;
    if (this.rafId === null) {
      this.rafId = requestAnimationFrame(this.flushFrame);
    }
  }

  private flushFrame = (): void => {
    this.rafId = null;
    if (this.disposed || !this.dirty) return;
    this.dirty = false;
    this.renderNow();
  };

  private ensureArtboardCache(): HTMLCanvasElement | null {
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
      return null;
    }
    const maxCacheSide = 2048;
    const { width, height } = this.doc.canvas;
    const largest = Math.max(width, height, 1);
    const targetScale = Math.max(1, this.dpr);
    const scale = largest * targetScale > maxCacheSide ? maxCacheSide / largest : targetScale;
    const cacheW = Math.max(1, Math.round(width * scale));
    const cacheH = Math.max(1, Math.round(height * scale));

    if (!this.artboardCache) {
      this.artboardCache = document.createElement('canvas');
    }
    if (
      this.artboardCacheDirty ||
      this.artboardCache.width !== cacheW ||
      this.artboardCache.height !== cacheH
    ) {
      this.artboardCache.width = cacheW;
      this.artboardCache.height = cacheH;
      this.artboardCacheScale = scale;
      const cacheCtx = this.artboardCache.getContext('2d');
      if (!cacheCtx) return null;
      cacheCtx.clearRect(0, 0, cacheW, cacheH);
      renderDocument(cacheCtx, this.doc, this.assets, {
        viewport: { panX: 0, panY: 0, zoom: scale },
        textures: this.textures,
        includeCheckerboard: this.doc.canvas.background.type === 'transparent',
        includeGuides: this.showGuides,
        includeCanvasShadow: false,
      });
      this.artboardCacheDirty = false;
    }
    return this.artboardCache;
  }

  public renderNow(): void {
    if (this.disposed) return;
    this.syncSize();
    const ctx = this.ctx;

    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = this.backgroundColor;
    ctx.fillRect(0, 0, this.cssWidth, this.cssHeight);

    const useCache = this.viewport.zoom <= 1.5;
    const cached = useCache ? this.ensureArtboardCache() : null;
    if (cached && this.artboardCacheScale > 0) {
      const { panX, panY, zoom } = this.viewport;
      const drawW = this.doc.canvas.width * zoom;
      const drawH = this.doc.canvas.height * zoom;
      ctx.save();
      ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
      ctx.shadowBlur = 42;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 20;
      ctx.drawImage(cached, panX, panY, drawW, drawH);
      ctx.restore();
    } else {
      renderDocument(ctx, this.doc, this.assets, {
        viewport: this.viewport,
        textures: this.textures,
        includeCheckerboard: this.doc.canvas.background.type === 'transparent',
        includeGuides: this.showGuides,
        includeCanvasShadow: true,
      });
    }

    const selectedTransforms: LayerTransform2D[] = [];
    for (const id of this.selectedIds) {
      const layer = this.doc.layers.find((l) => l.id === id);
      if (layer && layer.visible) selectedTransforms.push(layer.transform);
    }
    const hoveredLayer = this.hoveredId
      ? this.doc.layers.find((l) => l.id === this.hoveredId && l.visible)
      : undefined;

    const overlayState: OverlayChromeState = {
      viewport: this.viewport,
      canvasWidth: this.doc.canvas.width,
      canvasHeight: this.doc.canvas.height,
      selectedTransforms,
      hoveredTransform:
        hoveredLayer && !this.selectedIds.includes(hoveredLayer.id) ? hoveredLayer.transform : null,
      snapGuides: this.snapGuides,
      marqueeRect: this.marqueeRect,
      showRulers: this.showRulers,
      surfaceWidth: this.cssWidth,
      surfaceHeight: this.cssHeight,
    };
    renderOverlayChrome(ctx, overlayState);
    this.onRenderFrame?.(ctx, this.viewport);

    ctx.restore();
  }

  public destroy(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.canvas.removeEventListener('wheel', this.handleWheel);
    this.canvas.removeEventListener('pointerdown', this.handlePointerDown);
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    window.removeEventListener('pointercancel', this.handleWindowBlur);
    window.removeEventListener('blur', this.handleWindowBlur);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    if (typeof document !== 'undefined' && document.fonts) {
      document.fonts.removeEventListener?.('loadingdone', this.handleFontsLoaded);
    }
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    if (this.artboardCache) {
      this.artboardCache.width = 0;
      this.artboardCache.height = 0;
      this.artboardCache = null;
    }
  }
}
