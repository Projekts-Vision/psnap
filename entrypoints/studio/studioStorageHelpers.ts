import { stepSessionSchema, type StepSession } from '@/domain/recipes';
import type { StepSessionStorageAdapter } from '@/features/step-builder';
import { generateThumbnailFromBlob } from '@/processing/thumbnails';
import { checkRestrictedUrl } from '@/platform/chrome/restrictedUrl';
import { AssetRepository } from '@/storage/repositories/AssetRepository';
import { ThumbnailRepository } from '@/storage/repositories/ThumbnailRepository';
import { createId } from '@/shared/utilities';
import { STEP_SESSION_STORAGE_KEY } from './studioTypes';

export function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to decode image: ${src}`));
    img.src = src;
  });
}

export function extractRgbaFromSource(
  source: CanvasImageSource,
  width: number,
  height: number,
): { data: Uint8ClampedArray; width: number; height: number } {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, width);
  canvas.height = Math.max(1, height);
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable.');
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return {
      data: new Uint8ClampedArray(imageData.data),
      width: imageData.width,
      height: imageData.height,
    };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

export async function encodeRgbaToPngBlob(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, width);
  canvas.height = Math.max(1, height);
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable.');
    const copy = new Uint8ClampedArray(rgba.byteLength);
    copy.set(rgba);
    ctx.putImageData(new ImageData(copy, width, height), 0, 0);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('Failed to encode PNG blob.');
    return blob;
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const revokeLater = (): void => {
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };
  if (typeof chrome !== 'undefined' && chrome.downloads?.download) {
    chrome.downloads
      .download({ url, filename, saveAs: false })
      .then(revokeLater)
      .catch(() => {
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        a.click();
        revokeLater();
      });
    return;
  }
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  revokeLater();
}

export async function persistAssetWithThumbnail(params: {
  id?: string;
  blob: Blob;
  width: number;
  height: number;
  kind?: 'image' | 'sanitized-image' | 'logo' | 'export';
  sanitized?: boolean;
}): Promise<{ assetId: string; thumbnailId?: string; thumbnailBlob?: Blob }> {
  const assetRepo = new AssetRepository();
  const thumbRepo = new ThumbnailRepository();
  const assetId = params.id ?? createId('asset');
  const now = Date.now();
  const mimeType = params.blob.type || 'image/png';

  await assetRepo.putAsset(
    {
      id: assetId,
      kind: params.kind ?? (params.sanitized ? 'sanitized-image' : 'image'),
      mimeType,
      width: Math.max(1, Math.round(params.width)),
      height: Math.max(1, Math.round(params.height)),
      byteSize: params.blob.size,
      sanitized: params.sanitized,
      createdAt: now,
      updatedAt: now,
    },
    params.blob,
  );

  let thumbnailId: string | undefined;
  let thumbnailBlob: Blob | undefined;
  const isOverwrite = params.id !== undefined;
  let existingThumbId: string | undefined;
  if (isOverwrite || params.sanitized) {
    try {
      const existing = await thumbRepo.getByAssetId(assetId);
      existingThumbId = existing?.id;
      // Remove ALL prior thumbnails for this assetId before writing the replacement
      // so stale unsanitized PII thumbnails can never survive in IndexedDB.
      await thumbRepo.deleteByAssetId(assetId);
    } catch (err) {
      if (params.sanitized) throw err;
    }
  }

  try {
    const thumb = await generateThumbnailFromBlob(params.blob, { maxLongEdge: 400 });
    thumbnailId = existingThumbId ?? createId('thumb');
    thumbnailBlob = thumb.blob;
    await thumbRepo.putThumbnail(
      {
        id: thumbnailId,
        assetId,
        mimeType: thumb.mimeType,
        width: thumb.width,
        height: thumb.height,
        byteSize: thumb.blob.size,
        updatedAt: now,
      },
      thumb.blob,
    );
  } catch (err) {
    // Fail loudly when permanent sanitization cannot regenerate a clean thumbnail.
    if (params.sanitized) throw err;
  }

  return { assetId, thumbnailId, thumbnailBlob };
}

export function createChromeStepStorage(): StepSessionStorageAdapter {
  const key = STEP_SESSION_STORAGE_KEY;
  return {
    async load(_sessionId: string): Promise<StepSession | null> {
      try {
        let raw: unknown = null;
        if (typeof chrome !== 'undefined' && chrome.storage?.local) {
          const data = await chrome.storage.local.get(key);
          raw = data[key] ?? null;
        } else {
          const str = window.localStorage.getItem(key);
          raw = str ? JSON.parse(str) : null;
        }
        if (!raw) return null;
        const parsed = stepSessionSchema.safeParse(raw);
        return parsed.success ? parsed.data : null;
      } catch {
        return null;
      }
    },
    async save(session: StepSession): Promise<void> {
      try {
        if (typeof chrome !== 'undefined' && chrome.storage?.local) {
          await chrome.storage.local.set({ [key]: session });
        } else {
          window.localStorage.setItem(key, JSON.stringify(session));
        }
      } catch {
        // Non-fatal fallback; keep in-memory state responsive.
      }
    },
    async delete(_sessionId: string): Promise<void> {
      try {
        if (typeof chrome !== 'undefined' && chrome.storage?.local) {
          await chrome.storage.local.remove(key);
        } else {
          window.localStorage.removeItem(key);
        }
      } catch {
        // Ignore storage removal errors.
      }
    },
  };
}

const LAST_ACTIVE_TAB_KEY = 'psnap_last_active_tab';

function extractTabId(raw: unknown): number | undefined {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (raw && typeof raw === 'object' && 'tabId' in raw) {
    const id = (raw as { tabId?: unknown }).tabId;
    if (typeof id === 'number' && Number.isFinite(id)) return id;
  }
  return undefined;
}

async function readLastActiveTabId(): Promise<number | undefined> {
  if (typeof chrome === 'undefined') return undefined;
  try {
    const sessionArea = (chrome.storage as { session?: chrome.storage.StorageArea }).session;
    if (sessionArea) {
      const data = await sessionArea.get(LAST_ACTIVE_TAB_KEY);
      const id = extractTabId(data[LAST_ACTIVE_TAB_KEY]);
      if (id !== undefined) return id;
    }
  } catch {
    // Session storage may be unavailable.
  }
  try {
    if (chrome.storage?.local) {
      const data = await chrome.storage.local.get(LAST_ACTIVE_TAB_KEY);
      const id = extractTabId(data[LAST_ACTIVE_TAB_KEY]);
      if (id !== undefined) return id;
    }
  } catch {
    // Ignore storage read errors.
  }
  return undefined;
}

function isExtensionUrl(url: string | undefined): boolean {
  if (!url) return false;
  return url.startsWith('chrome-extension://') || url.startsWith('extension://');
}

function isAcceptableTab(tab: chrome.tabs.Tab): boolean {
  if (tab.id === undefined) return false;
  // Under MV3 activeTab-only, Chrome masks tab.url as undefined on non-granted tabs.
  if (!tab.url) return true;
  return !isExtensionUrl(tab.url) && !checkRestrictedUrl(tab.url).restricted;
}

export async function findCapturableWebTab(
  preferredTabId?: number,
): Promise<{ id: number; url?: string; title?: string } | null> {
  if (typeof chrome === 'undefined' || !chrome.tabs?.query) return null;

  let currentTabId: number | undefined;
  try {
    const current = await chrome.tabs.getCurrent();
    currentTabId = current?.id;
  } catch {
    // Popup/options contexts may not have a current tab.
  }

  const urlSourceRaw =
    typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search).get('sourceTabId')
      : null;
  const urlSourceTabId = urlSourceRaw ? Number(urlSourceRaw) : undefined;
  const storedTabId = await readLastActiveTabId();

  const candidateIds = [preferredTabId, urlSourceTabId, storedTabId].filter(
    (id): id is number => typeof id === 'number' && Number.isFinite(id) && id !== currentTabId,
  );
  for (const id of candidateIds) {
    try {
      const tab = await chrome.tabs.get(id);
      if (tab.id !== undefined && isAcceptableTab(tab)) {
        return { id: tab.id, url: tab.url, title: tab.title };
      }
    } catch {
      // Tab may have closed; continue fallback.
    }
  }

  const tabs = await chrome.tabs.query({});
  const nonSelf = tabs
    .filter((tab) => tab.id !== undefined && tab.id !== currentTabId)
    .sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0));

  // Prefer tabs with visible capturable URLs first.
  const visibleMatch = nonSelf.find(
    (tab) =>
      Boolean(tab.url) && !isExtensionUrl(tab.url) && !checkRestrictedUrl(tab.url).restricted,
  );
  if (visibleMatch && visibleMatch.id !== undefined) {
    return { id: visibleMatch.id, url: visibleMatch.url, title: visibleMatch.title };
  }

  // Fallback to most recently active non-extension tab when Chrome masks URLs under activeTab.
  const maskedMatch = nonSelf.find((tab) => !tab.url || !isExtensionUrl(tab.url));
  return maskedMatch && maskedMatch.id !== undefined
    ? { id: maskedMatch.id, url: maskedMatch.url, title: maskedMatch.title }
    : null;
}
