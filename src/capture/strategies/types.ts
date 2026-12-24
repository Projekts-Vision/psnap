/**
 * Pure, React-free adapter contracts for P-Snap Capture Strategies.
 * Directly reuses canonical domain contracts from `@/domain/capture`.
 */

import type {
  CaptureContext,
  CaptureTabInfo,
  CleanCaptureOptions,
  Rectangle,
} from '@/domain/capture';
import type { CdpEmulationSession } from '../emulation/CdpEmulationSession';
import type { CanvasFactory, RgbaBuffer, TileFrameSource } from '../stitching/TileAssembler';

export type {
  CaptureContext,
  CaptureMode,
  CaptureProgress,
  CaptureRequest,
  CaptureResult,
  CaptureStrategy,
  CaptureTabInfo,
  CaptureWarning,
  CaptureWarningCode,
  CleanCaptureOptions,
  ContainerCaptureOptions,
  Dimensions,
  JobStatus,
  Rectangle,
  ResponsiveTarget,
} from '@/domain/capture';

/**
 * Extended CaptureContext provided by CaptureEngine allowing LIFO cleanup registration.
 * Strategies accept plain CaptureContext too and fall back to inline try/finally cleanup.
 */
export interface EngineCaptureContext extends CaptureContext {
  registerCleanup?(fn: () => Promise<void> | void): void;
}

/**
 * Raw image frame returned by browser or CDP capture adapters.
 */
export type CapturedRawFrame =
  | {
      readonly kind: 'rgba';
      readonly buffer: RgbaBuffer;
      readonly width: number;
      readonly height: number;
      readonly mimeType?: 'image/png' | 'image/jpeg' | 'image/webp';
    }
  | {
      readonly kind: 'bitmap';
      readonly bitmap: ImageBitmap;
      readonly width: number;
      readonly height: number;
      readonly mimeType?: 'image/png' | 'image/jpeg' | 'image/webp';
    }
  | {
      readonly kind: 'blob';
      readonly blob: Blob;
      readonly width?: number;
      readonly height?: number;
      readonly mimeType?: 'image/png' | 'image/jpeg' | 'image/webp';
    }
  | {
      readonly kind: 'dataUrl';
      readonly dataUrl: string;
      readonly width?: number;
      readonly height?: number;
      readonly mimeType?: 'image/png' | 'image/jpeg' | 'image/webp';
    };

export interface PersistAssetInput {
  captureId: string;
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  width: number;
  height: number;
  blob?: Blob;
  rgba?: RgbaBuffer;
  dataUrl?: string;
  label?: string;
  chunkIndex?: number;
  totalChunks?: number;
}

export interface PageMetrics {
  scrollWidth: number;
  scrollHeight: number;
  viewportWidth: number;
  viewportHeight: number;
  scrollX: number;
  scrollY: number;
  devicePixelRatio: number;
  stickyHeaderHeight?: number;
  hasFixedElements?: boolean;
  url?: string;
  title?: string;
}

export interface ElementInfo {
  selector: string;
  tagName: string;
  /** Viewport-relative bounding rect (getBoundingClientRect, reflects CSS transforms). */
  rect: Rectangle;
  /** Document-relative bounding rect (includes current scroll offsets). */
  documentRect: Rectangle;
  /** Optional expanded padding/shadow box if element has CSS transform/clip-path/overflow. */
  visualRect?: Rectangle;
  isCrossOriginIframe?: boolean;
  isClipped?: boolean;
  hasTransform?: boolean;
  padding?: { top: number; right: number; bottom: number; left: number };
}

export interface ContainerInfo {
  selector?: string;
  /** Container visible viewport rect in CSS px (viewport-relative). */
  viewportRect: Rectangle;
  scrollWidth: number;
  scrollHeight: number;
  clientWidth: number;
  clientHeight: number;
  scrollLeft: number;
  scrollTop: number;
  stickyHeaderHeight?: number;
  isVirtualized?: boolean;
  hasNestedScroll?: boolean;
  devicePixelRatio: number;
}

export interface ContainerScrollResult {
  x: number;
  y: number;
  scrollWidth: number;
  scrollHeight: number;
  changed: boolean;
}

export interface BrowserCaptureAdapter {
  captureVisibleTab(
    tabId: number,
    options?: { format?: 'png' | 'jpeg'; quality?: number },
  ): Promise<CapturedRawFrame>;
  getTabInfo(tabId: number): Promise<CaptureTabInfo>;
  persistAsset(input: PersistAssetInput): Promise<{ assetId: string }>;
}

export interface ContentPageAdapter {
  getPageMetrics(tabId: number): Promise<PageMetrics>;
  waitForPageSettle(
    tabId: number,
    options?: { waitFonts?: boolean; triggerLazyImages?: boolean; timeoutMs?: number },
  ): Promise<void>;
  scrollTo(tabId: number, x: number, y: number): Promise<{ x: number; y: number }>;
  getElementInfo(tabId: number, selector: string): Promise<ElementInfo | null>;
  scrollElementIntoView(tabId: number, selector: string): Promise<ElementInfo | null>;
  getContainerInfo(tabId: number, selector?: string): Promise<ContainerInfo | null>;
  scrollContainerTo(
    tabId: number,
    selector: string | undefined,
    x: number,
    y: number,
  ): Promise<ContainerScrollResult>;
  applyCleanCapture(tabId: number, options: CleanCaptureOptions): Promise<string>;
  setFixedElementsHidden(tabId: number, hidden: boolean, containerSelector?: string): Promise<void>;
  hideOverlay(tabId: number): Promise<void>;
  restoreOverlay(tabId: number): Promise<void>;
  restorePage(tabId: number, token?: string): Promise<void>;
  saveScrollTree(tabId: number): Promise<string>;
  restoreScrollTree(tabId: number, token: string): Promise<void>;
  /** Optional countdown hook displayed strictly excluded from capture output. */
  showCountdown?(tabId: number, delayMs: number, signal: AbortSignal): Promise<void>;
}

export type CdpSessionFactory = (tabId: number) => CdpEmulationSession;

export interface CaptureRateLimiterLike {
  wait(signal: AbortSignal): Promise<void>;
}

export interface StrategyDependencies {
  browser: BrowserCaptureAdapter;
  content: ContentPageAdapter;
  cdpSessionFactory?: CdpSessionFactory;
  canvasFactory?: CanvasFactory;
  decodeFrame?: (frame: CapturedRawFrame) => Promise<TileFrameSource>;
  /** Optional shared rate limiter (e.g. from JobCoordinator) across concurrent jobs. */
  rateLimiter?: CaptureRateLimiterLike;
  minCaptureIntervalMs?: number;
  now?: () => number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  maxCanvasSide?: number;
  maxChunkBytes?: number;
  maxFullPageTiles?: number;
  maxContainerSteps?: number;
  maxContainerHeightCssPx?: number;
  maxVirtualizedStaleSteps?: number;
  captureHorizontalOverflow?: boolean;
}
