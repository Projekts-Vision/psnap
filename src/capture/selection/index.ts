export {
  ASPECT_RATIO_VALUES,
  clampNumber,
  clampRectToViewport,
  constrainAspectRatio,
  formatDimensions,
  normalizeRect,
  nudgeRect,
  resizeRectByHandle,
  snapCoordinate,
  snapRectMove,
  type AspectRatioLock,
  type Rect,
  type ResizeHandle,
  type SnapRectResult,
  type SnapResult,
  type SnapTargets,
  type ViewportBounds,
} from './geometry';

export {
  applyShadowStyles,
  buildUniqueSelector,
  collectViewportSnapTargets,
  createOverlayHost,
  formatElementLabel,
  hideHostForCapture,
  isCrossOriginIframe,
  isOverlayNode,
  parsePxValue,
  PSNAP_OVERLAY_ATTR,
  restoreHostAfterCapture,
  waitAnimationFrames,
} from './domUtils';

export {
  ShadowOverlay,
  type ShadowOverlayOptions,
  type ShadowOverlaySelection,
} from './ShadowOverlay';

export {
  ElementPicker,
  extractElementStyles,
  type BoxSides,
  type ElementPickerOptions,
  type ElementPickResult,
  type ElementStyleSpec,
} from './ElementPicker';

export {
  MultiRegionSelector,
  type MultiRegionOptions,
  type MultiRegionResult,
} from './MultiRegionSelector';

export { QuickPreviewOverlay, type QuickPreviewOptions } from './QuickPreviewOverlay';

export {
  exportAnnotatedPng,
  mapClientToImageCoords,
  renderQuickPreviewAnnotation,
  renderQuickPreviewFrame,
  type QuickPoint,
  type QuickPreviewAnnotation,
  type QuickPreviewTool,
} from './quickPreviewRenderer';

export {
  applyCleanCapture,
  CleanCaptureController,
  type CleanCaptureApplyOptions,
  type CleanCaptureApplyResult,
  type CleanCaptureInteractiveResult,
} from './CleanCapture';

export { runCountdownHud, type CountdownOptions, type CountdownResult } from './CountdownHud';

export {
  discoverScrollContainers,
  saveAllScrollPositions,
  ScrollContainerFinder,
  type ScrollContainerInfo,
  type StickyHeaderInfo,
} from './ScrollContainerFinder';

export {
  captureScrollTreeSnapshot,
  collectPrivacyScanInput,
  getContainerInfoBySelector,
  getElementInfoBySelector,
  getPageMetrics,
  restoreScrollTreeSnapshot,
  scrollContainerToPosition,
  scrollElementIntoViewBySelector,
  scrollPageTo,
  setFixedElementsHidden,
  waitForPageSettle,
  type RawPrivacyFormField,
  type RawPrivacyTextNode,
  type ScrollTreeSnapshot,
} from './domCaptureHelpers';
