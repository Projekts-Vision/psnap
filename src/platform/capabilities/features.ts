export interface BrowserCapabilities {
  offscreenCanvas: boolean;
  captureVisibleTab: boolean;
  clipboardItem: boolean;
  clipboardWrite: boolean;
  storageEstimate: boolean;
  webWorker: boolean;
  offscreenDocument: boolean;
  chromeDownloads: boolean;
  chromeScripting: boolean;
  chromePermissions: boolean;
}

export function hasOffscreenCanvas(): boolean {
  return typeof OffscreenCanvas !== 'undefined';
}

export function hasCaptureVisibleTab(): boolean {
  return (
    typeof chrome !== 'undefined' &&
    typeof chrome.tabs !== 'undefined' &&
    typeof chrome.tabs.captureVisibleTab === 'function'
  );
}

export function hasClipboardItem(): boolean {
  return (
    typeof ClipboardItem !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    typeof navigator.clipboard !== 'undefined' &&
    typeof navigator.clipboard.write === 'function'
  );
}

export function hasStorageEstimate(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.storage !== 'undefined' &&
    typeof navigator.storage.estimate === 'function'
  );
}

export function hasWebWorker(): boolean {
  return typeof Worker !== 'undefined';
}

export function hasOffscreenDocumentApi(): boolean {
  return (
    typeof chrome !== 'undefined' &&
    typeof chrome.offscreen !== 'undefined' &&
    typeof chrome.offscreen.createDocument === 'function'
  );
}

export function detectBrowserCapabilities(): BrowserCapabilities {
  const hasChrome = typeof chrome !== 'undefined';
  return {
    offscreenCanvas: hasOffscreenCanvas(),
    captureVisibleTab: hasCaptureVisibleTab(),
    clipboardItem: hasClipboardItem(),
    clipboardWrite: hasClipboardItem(),
    storageEstimate: hasStorageEstimate(),
    webWorker: hasWebWorker(),
    offscreenDocument: hasOffscreenDocumentApi(),
    chromeDownloads:
      hasChrome &&
      typeof chrome.downloads !== 'undefined' &&
      typeof chrome.downloads.download === 'function',
    chromeScripting:
      hasChrome &&
      typeof chrome.scripting !== 'undefined' &&
      typeof chrome.scripting.executeScript === 'function',
    chromePermissions:
      hasChrome &&
      typeof chrome.permissions !== 'undefined' &&
      typeof chrome.permissions.contains === 'function',
  };
}
