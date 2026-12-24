import type { CaptureDestination, CaptureResult } from '@/domain/capture';
import { interpolateFilenamePattern } from '@/domain/recipes';
import { chromeDownloadsAdapter } from '@/platform/chrome';
import { hasClipboardItem } from '@/platform/capabilities';
import { sanitizeFilename } from '@/shared';
import { openLibraryTab, openStudioTab } from './navigation';

export interface DestinationOutcome {
  destination: CaptureDestination;
  completed: boolean;
  openedTabId?: number;
  downloadId?: number;
  fallbackUsed?: boolean;
  message?: string;
}

export interface DestinationDependencies {
  filenamePattern?: string;
  format?: 'png' | 'jpeg' | 'webp';
  showcase?: boolean;
  captureIds?: string[];
  sourceTabId?: number;
  copiedToClipboard?: boolean;
  showPreview?: (params: {
    result: CaptureResult;
    assetId: string;
    blob: Blob;
    filename: string;
    copiedToClipboard: boolean;
  }) => Promise<void>;
  getAssetBlob?: (assetId: string) => Promise<Blob | null>;
  writeClipboardPng?: (blob: Blob) => Promise<void>;
  downloadUrl?: (url: string, filename: string) => Promise<number>;
  openStudio?: (params: {
    captureId: string;
    captureIds?: string[];
    showcase?: boolean;
    sourceTabId?: number;
  }) => Promise<{ id: number }>;
  openLibrary?: (params?: { sourceTabId?: number }) => Promise<{ id: number }>;
  createObjectUrl?: (blob: Blob) => string;
  revokeObjectUrl?: (url: string) => void;
}

async function blobToDataUrlFallback(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return `data:${blob.type || 'image/png'};base64,${btoa(binary)}`;
}

function buildDefaultFilename(
  result: CaptureResult,
  pattern?: string,
  format: 'png' | 'jpeg' | 'webp' = 'png',
): string {
  const ext = format === 'jpeg' ? 'jpg' : format;
  if (pattern && pattern.trim().length > 0) {
    return interpolateFilenamePattern(
      pattern,
      {
        url: result.sourceUrl,
        width: result.pixelDimensions.width,
        height: result.pixelDimensions.height,
        mode: result.strategy,
        title: result.sourceTitle,
      },
      ext,
    );
  }
  const base = sanitizeFilename(
    result.sourceTitle || `psnap-${result.strategy}-${result.captureId}`,
  );
  return base.toLowerCase().endsWith(`.${ext}`) ? base : `${base}.${ext}`;
}

async function defaultWriteClipboardPng(blob: Blob): Promise<void> {
  if (!hasClipboardItem()) {
    throw new Error('ClipboardItem image copy is not supported in this browser context.');
  }
  const pngBlob = blob.type === 'image/png' ? blob : new Blob([blob], { type: 'image/png' });
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
}

export async function routeCaptureDestination(
  destination: CaptureDestination,
  result: CaptureResult,
  deps: DestinationDependencies = {},
): Promise<DestinationOutcome> {
  const openStudio = deps.openStudio ?? openStudioTab;
  const openLibrary =
    deps.openLibrary ??
    ((params?: { sourceTabId?: number }) =>
      openLibraryTab({ tab: 'assets', sourceTabId: params?.sourceTabId }));

  if (destination === 'studio') {
    const tab = await openStudio({
      captureId: result.captureId,
      captureIds: deps.captureIds,
      showcase: deps.showcase,
      sourceTabId: deps.sourceTabId,
    });
    return {
      destination,
      completed: true,
      openedTabId: tab.id,
    };
  }

  if (destination === 'library') {
    const tab = await openLibrary({ sourceTabId: deps.sourceTabId });
    return {
      destination,
      completed: true,
      openedTabId: tab.id,
    };
  }

  if (destination === 'preview') {
    const previewAssetId = result.assetIds[0];
    const previewBlob =
      previewAssetId && deps.getAssetBlob ? await deps.getAssetBlob(previewAssetId) : null;
    if (previewAssetId && previewBlob && deps.showPreview) {
      try {
        const filename = buildDefaultFilename(result, deps.filenamePattern, deps.format ?? 'png');
        await deps.showPreview({
          result,
          assetId: previewAssetId,
          blob: previewBlob,
          filename,
          copiedToClipboard: Boolean(deps.copiedToClipboard),
        });
        return { destination, completed: true };
      } catch {
        // Fall back to Studio if the target page cannot host the Quick Preview overlay (e.g. PDF viewer).
      }
    }
    const tab = await openStudio({
      captureId: result.captureId,
      captureIds: deps.captureIds,
      showcase: deps.showcase,
      sourceTabId: deps.sourceTabId,
    });
    return {
      destination,
      completed: true,
      openedTabId: tab.id,
      fallbackUsed: true,
      message: 'Quick Preview unavailable on this page; opened Studio instead.',
    };
  }

  const primaryAssetId = result.assetIds[0];
  if (!primaryAssetId || !deps.getAssetBlob) {
    return {
      destination,
      completed: false,
      message: 'Capture asset blob is unavailable for immediate export.',
    };
  }

  const blob = await deps.getAssetBlob(primaryAssetId);
  if (!blob) {
    return {
      destination,
      completed: false,
      message: 'Captured asset could not be loaded from local storage.',
    };
  }

  if (destination === 'clipboard') {
    try {
      const write = deps.writeClipboardPng ?? defaultWriteClipboardPng;
      await write(blob);
      return { destination, completed: true };
    } catch (err) {
      const fallbackMessage =
        err instanceof Error
          ? `Clipboard unavailable (${err.message}). Capture remains saved in Library.`
          : 'Clipboard unavailable. Capture remains saved in Library.';
      return {
        destination,
        completed: false,
        fallbackUsed: true,
        message: fallbackMessage,
      };
    }
  }

  // Download destination (MV3 service workers lack URL.createObjectURL, so fall back to data URL).
  const canUseObjectUrl =
    typeof deps.createObjectUrl === 'function' ||
    (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function');
  const downloadFn =
    deps.downloadUrl ??
    ((url: string, filename: string) => chromeDownloadsAdapter.download({ url, filename }));
  const filename = buildDefaultFilename(result, deps.filenamePattern, deps.format ?? 'png');

  if (!canUseObjectUrl) {
    const dataUrl = await blobToDataUrlFallback(blob);
    const downloadId = await downloadFn(dataUrl, filename);
    return { destination, completed: true, downloadId };
  }

  const createUrl = deps.createObjectUrl ?? ((b: Blob) => URL.createObjectURL(b));
  const revokeUrl = deps.revokeObjectUrl ?? ((u: string) => URL.revokeObjectURL(u));
  const objectUrl = createUrl(blob);
  try {
    const downloadId = await downloadFn(objectUrl, filename);
    return { destination, completed: true, downloadId };
  } finally {
    // Allow Chrome downloads manager a brief tick to read blob URLs before revoking.
    setTimeout(() => revokeUrl(objectUrl), 10_000);
  }
}
