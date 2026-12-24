import type {
  CaptureDestination,
  CaptureMode,
  CaptureProgress,
  CaptureRequest,
  CaptureResult,
  Dimensions,
  JobStatus,
  Rectangle,
} from '@/domain/capture';
import type { CaptureRecord, CollectionRecord, JobRecord, ProjectRecord } from '@/domain/assets';
import type { QuickPreviewAnnotation, StudioDocument } from '@/domain/documents';
import type { ExportImageFormat } from '@/domain/recipes';
import type { SerializedError } from '@/shared/errors';

export const PROTOCOL_VERSION = 1 as const;

export type MessageSenderRole =
  'popup' | 'studio' | 'library' | 'options' | 'content' | 'offscreen' | 'background';

export interface MessageEnvelope<T = unknown, TType extends string = string> {
  protocolVersion: number;
  requestId: string;
  type: TType;
  payload: T;
}

export type MessageResponse<T = unknown> =
  | { ok: true; requestId: string; data: T }
  | { ok: false; requestId: string; error: SerializedError };

export type ExtensionTheme = 'dark' | 'light' | 'system';

export interface PrivacyDetectorFlags {
  email: boolean;
  phone: boolean;
  card: boolean;
  ip: boolean;
  formField: boolean;
}

export type PrivacyScanCategory =
  'email' | 'phone' | 'card' | 'ipv4' | 'ipv6' | 'form-field' | 'custom';

export interface ExtensionSettings {
  theme: ExtensionTheme;
  defaultExportFormat: ExportImageFormat;
  defaultExportQuality: number;
  defaultDelayMs: number;
  defaultFilenamePattern: string;
  storageBudgetMb: number;
  enableSnapGuides: boolean;
  includeCursor: boolean;
  privacyAutoScan: boolean;
  exportScale?: number;
  customPrivacyPatterns?: string[];
  privacyDetectors?: PrivacyDetectorFlags;
  preferredCaptureDestination?: CaptureDestination;
  autoCopyToClipboard?: boolean;
  cleanCaptureFreezeAnimations?: boolean;
  defaultScaleFactor?: number;
  storageWarningThresholdPct?: number;
}

export type OverlayMode = 'region' | 'multi-region' | 'element' | 'container' | 'clean-capture';

export interface OffscreenTileInput {
  assetId?: string;
  dataUrl?: string;
  sourceCropRect: Rectangle;
  destRect: Rectangle;
  segmentIndex: number;
}

export interface RedactionMaskRegion {
  rect: Rectangle;
  mode: 'blur' | 'pixelate' | 'mask';
  color?: string;
  intensity?: number;
}

export type PrivacyFindingKind =
  'email' | 'phone' | 'payment-card' | 'ip-address' | 'form-secret' | 'custom';

export interface PrivacyFinding {
  id: string;
  kind: PrivacyFindingKind;
  label: string;
  rect: Rectangle;
  selector?: string;
  confidence: number;
  previewMasked: string;
}

export interface ElementStyleSnapshot {
  id?: string;
  selector: string;
  tagName: string;
  rect: Rectangle;
  padding: { top: number; right: number; bottom: number; left: number };
  margin: { top: number; right: number; bottom: number; left: number };
  borderWidth?: { top: number; right: number; bottom: number; left: number };
  borderColor?: string;
  borderRadius: string;
  borderRadii?: { topLeft: number; topRight: number; bottomRight: number; bottomLeft: number };
  fontFamily: string;
  fontSize: string;
  fontSizePx?: number;
  fontWeight: string;
  lineHeight: string;
  lineHeightPx?: number | 'normal';
  letterSpacing?: number;
  color: string;
  backgroundColor: string;
  devicePixelRatio?: number;
  scrollX?: number;
  scrollY?: number;
}

export interface MessagePayloadMap {
  'capture:start': { request: CaptureRequest };
  'capture:cancel': { jobId: string; reason?: string };
  'capture:status': { jobId?: string; tabId?: number };

  'overlay:start': {
    jobId: string;
    tabId: number;
    mode: OverlayMode;
    aspectRatio?: number;
    showRulers?: boolean;
    showMagnifier?: boolean;
  };
  'overlay:select': {
    jobId: string;
    regions: Rectangle[];
    viewport: Dimensions;
    devicePixelRatio: number;
  };
  'overlay:pick-element': {
    jobId: string;
    selector: string;
    rect: Rectangle;
    viewport: Dimensions;
    devicePixelRatio: number;
    scrollable?: boolean;
  };
  'overlay:clean-capture': {
    jobId: string;
    hiddenSelectors: string[];
    freezeAnimations: boolean;
  };
  'overlay:cancel': { jobId: string; reason?: string };

  'offscreen:stitch': {
    jobId: string;
    pixelDimensions: Dimensions;
    tiles: OffscreenTileInput[];
    format: ExportImageFormat;
    quality?: number;
  };
  'offscreen:crop': {
    jobId: string;
    sourceDataUrl?: string;
    sourceAssetId?: string;
    cropRect: Rectangle;
    format: ExportImageFormat;
    quality?: number;
  };
  'offscreen:encode': {
    jobId: string;
    sourceDataUrl?: string;
    sourceAssetId?: string;
    format: ExportImageFormat;
    quality?: number;
    targetDimensions?: Dimensions;
  };
  'offscreen:sanitize': {
    jobId: string;
    sourceDataUrl?: string;
    sourceAssetId?: string;
    regions: RedactionMaskRegion[];
    format: ExportImageFormat;
    quality?: number;
  };
  'offscreen:diff': {
    jobId: string;
    beforeAssetId?: string;
    afterAssetId?: string;
    beforeDataUrl?: string;
    afterDataUrl?: string;
    threshold?: number;
  };
  'offscreen:thumbnail': {
    assetId: string;
    sourceDataUrl?: string;
    maxWidth: number;
    maxHeight: number;
    format?: ExportImageFormat;
  };
  'offscreen:clipboard': {
    dataUrl: string;
  };

  'preview:download': {
    captureId: string;
    dataUrl: string;
    filename?: string;
  };
  'preview:open-studio': {
    captureId: string;
    assetId: string;
    sourceTabId?: number;
    annotations: QuickPreviewAnnotation[];
  };
  'preview:copy': {
    dataUrl: string;
  };

  'studio:open': {
    projectId?: string;
    captureId?: string;
    assetIds?: string[];
  };
  'studio:save': {
    projectId?: string;
    document: StudioDocument;
    thumbnailAssetId?: string;
  };

  'library:query': {
    tab: 'assets' | 'projects' | 'favorites' | 'collections';
    search?: string;
    domain?: string;
    mode?: CaptureMode;
    collectionId?: string;
    limit?: number;
    offset?: number;
  };

  'privacy:scan': {
    tabId: number;
    customPatterns?: string[];
    enabledCategories?: PrivacyScanCategory[];
    includeFormFields?: boolean;
  };

  'devlens:inspect': {
    tabId: number;
    selector?: string;
    point?: { x: number; y: number };
    interactive?: boolean;
  };

  'recipe:run': {
    recipeId: string;
    tabId: number;
  };

  'permission:check': {
    permissions: string[];
    origins?: string[];
  };

  'settings:get': {
    keys?: Array<keyof ExtensionSettings>;
  };
  'settings:set': {
    patch: Partial<ExtensionSettings>;
  };
}

export interface MessageResponseMap {
  'capture:start': {
    jobId: string;
    status: JobStatus;
    captureId?: string;
    result?: CaptureResult;
  };
  'capture:cancel': { jobId: string; cancelled: boolean };
  'capture:status': { jobs: JobRecord[]; activeProgress?: CaptureProgress };

  'overlay:start': { started: boolean; jobId: string };
  'overlay:select': { accepted: boolean; jobId: string };
  'overlay:pick-element': { accepted: boolean; jobId: string };
  'overlay:clean-capture': { appliedCount: number; jobId: string };
  'overlay:cancel': { cancelled: boolean; jobId: string };

  'offscreen:stitch': {
    dataUrl: string;
    byteSize: number;
    dimensions: Dimensions;
    mimeType: string;
  };
  'offscreen:crop': { dataUrl: string; byteSize: number; dimensions: Dimensions; mimeType: string };
  'offscreen:encode': {
    dataUrl: string;
    byteSize: number;
    dimensions: Dimensions;
    mimeType: string;
  };
  'offscreen:sanitize': {
    dataUrl: string;
    byteSize: number;
    dimensions: Dimensions;
    mimeType: string;
    verifiedRemoved: boolean;
  };
  'offscreen:diff': {
    mismatchPixels: number;
    totalPixels: number;
    mismatchRatio: number;
    dimensionMismatch: boolean;
    diffDataUrl: string;
  };
  'offscreen:thumbnail': {
    dataUrl: string;
    byteSize: number;
    dimensions: Dimensions;
    mimeType: string;
  };
  'offscreen:clipboard': {
    copied: boolean;
    error?: string;
  };

  'preview:download': {
    downloadId?: number;
    filename: string;
  };
  'preview:open-studio': {
    projectId: string;
    tabId?: number;
    url: string;
  };
  'preview:copy': {
    copied: boolean;
    error?: string;
  };

  'studio:open': { tabId: number; url: string };
  'studio:save': { project: ProjectRecord };

  'library:query': {
    captures: CaptureRecord[];
    projects: ProjectRecord[];
    collections: CollectionRecord[];
    totalCount: number;
  };

  'privacy:scan': {
    findings: PrivacyFinding[];
    scannedAt: number;
    devicePixelRatio?: number;
    scrollX?: number;
    scrollY?: number;
    viewportWidth?: number;
    viewportHeight?: number;
  };

  'devlens:inspect': { snapshot: ElementStyleSnapshot | null };

  'recipe:run': { jobId: string; status: JobStatus };

  'permission:check': { granted: Record<string, boolean> };

  'settings:get': { settings: Partial<ExtensionSettings> };
  'settings:set': { settings: ExtensionSettings };
}

export type MessageType = keyof MessagePayloadMap;

export type PSnapMessage = {
  [K in MessageType]: MessageEnvelope<MessagePayloadMap[K], K>;
}[MessageType];

export type PSnapMessageOf<K extends MessageType> = MessageEnvelope<MessagePayloadMap[K], K>;
export type PSnapResponseOf<K extends MessageType> = MessageResponse<MessageResponseMap[K]>;
