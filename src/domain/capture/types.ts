export type CaptureMode =
  | 'viewport'
  | 'full-page'
  | 'region'
  | 'element'
  | 'container'
  | 'custom-viewport'
  | 'multi-region'
  | 'responsive';

export type CaptureDestination = 'preview' | 'studio' | 'library' | 'download' | 'clipboard';

export interface Dimensions {
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface Rectangle extends Dimensions {
  x: number;
  y: number;
}

export interface ScrollOffset {
  x: number;
  y: number;
}

export interface CleanCaptureOptions {
  hiddenSelectors: string[];
  freezeAnimations: boolean;
}

export interface ContainerCaptureOptions {
  selector?: string;
  maxScrollSteps?: number;
  includeStickyHeaders?: boolean;
}

export interface ResponsiveTarget {
  id?: string;
  label?: string;
  name?: string;
  width: number;
  height: number;
  deviceScaleFactor?: number;
  mobile?: boolean;
  presetId?: string;
}

export interface CaptureRequest {
  id: string;
  tabId: number;
  mode: CaptureMode;
  viewport?: Dimensions;
  region?: Rectangle;
  regions?: Rectangle[];
  elementSelector?: string;
  container?: ContainerCaptureOptions;
  responsiveTargets?: ResponsiveTarget[];
  deviceScaleFactor?: number;
  delayMs?: number;
  fullPage?: boolean;
  mobile?: boolean;
  cleanCapture?: CleanCaptureOptions;
  maxTileDimension?: number;
  autoCopy?: boolean;
  destination: CaptureDestination;
}

export type CaptureWarningCode =
  | 'SEGMENTED_CANVAS'
  | 'DPR_CLAMPED'
  | 'STICKY_HEADER_DETECTED'
  | 'CROSS_ORIGIN_FRAME'
  | 'DYNAMIC_CONTENT'
  | 'SCROLL_RESTORE_PARTIAL'
  | 'EMULATION_UNAVAILABLE'
  | 'MEMORY_PRESSURE'
  | 'RATE_LIMITED'
  | 'VIRTUALIZED_CONTAINER'
  | 'FALLBACK_USED';

export interface CaptureWarning {
  code: CaptureWarningCode;
  message: string;
  recoverable: boolean;
  details?: Readonly<Record<string, unknown>>;
}

export interface CaptureResult {
  captureId: string;
  assetIds: string[];
  sourceUrl?: string;
  sourceTitle?: string;
  cssDimensions: Dimensions;
  pixelDimensions: Dimensions;
  devicePixelRatio: number;
  strategy: string;
  createdAt: number;
  durationMs: number;
  warnings: CaptureWarning[];
  regionsCount?: number;
  tilesCount?: number;
  copiedToClipboard?: boolean;
}

export interface CaptureTabInfo {
  tabId: number;
  url?: string;
  title?: string;
  viewport?: Dimensions;
  devicePixelRatio?: number;
}

export interface CaptureProgress {
  jobId: string;
  status: JobStatus;
  phase: string;
  percent: number;
  completedTiles?: number;
  totalTiles?: number;
  message?: string;
}

export type JobStatus =
  | 'idle'
  | 'preparing'
  | 'selecting'
  | 'capturing'
  | 'processing'
  | 'persisting'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'interrupted';

export interface CaptureContext {
  readonly jobId: string;
  readonly signal: AbortSignal;
  reportProgress(progress: Omit<CaptureProgress, 'jobId'>): void;
  emitWarning(warning: CaptureWarning): void;
  getTabInfo(tabId: number): Promise<CaptureTabInfo>;
  now(): number;
}

export interface CaptureStrategy {
  readonly id: string;
  supports(request: CaptureRequest): Promise<boolean>;
  capture(
    request: CaptureRequest,
    context: CaptureContext,
    signal: AbortSignal,
  ): Promise<CaptureResult>;
}
