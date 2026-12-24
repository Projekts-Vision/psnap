export const MAX_PREF_STRING_BYTES = 16 * 1024; // 16 KiB hard cap per preference string
export const MAX_PREF_ENTRY_BYTES = 32 * 1024; // 32 KiB hard cap per serialized preference entry
const DATA_IMAGE_PREFIX = /^data:image\//i;
const LARGE_BASE64_PATTERN = /^[A-Za-z0-9+/=\s]{8192,}$/;

export type CaptureFormat = 'png' | 'jpeg' | 'webp';

export interface ActiveTabInfo {
  id: number;
  windowId: number;
  url?: string;
  title?: string;
  favIconUrl?: string;
  width?: number;
  height?: number;
}

export interface DownloadOptions {
  url: string;
  filename: string;
  saveAs?: boolean;
  conflictAction?: 'uniquify' | 'overwrite' | 'prompt';
}

export interface ChromeCommandInfo {
  name: string;
  description?: string;
  shortcut?: string;
}

function getChrome(): typeof chrome {
  if (typeof chrome === 'undefined') {
    throw new Error('Chrome extension APIs are unavailable in this runtime context.');
  }
  return chrome;
}

function estimateUtf8Bytes(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

function assertLightweightPreferenceValue(key: string, value: unknown, depth = 0): void {
  if (depth > 8) {
    throw new Error(`Preference "${key}" exceeds maximum nesting depth.`);
  }
  if (value === null || value === undefined) return;
  if (typeof value === 'boolean' || typeof value === 'number') return;
  if (typeof value === 'string') {
    if (DATA_IMAGE_PREFIX.test(value.trim())) {
      throw new Error(
        `Refusing to store image data URL in chrome.storage.local under "${key}". Store binary assets in IndexedDB.`,
      );
    }
    if (LARGE_BASE64_PATTERN.test(value.trim())) {
      throw new Error(
        `Refusing to store large base64 payload in chrome.storage.local under "${key}". Store binary assets in IndexedDB.`,
      );
    }
    if (estimateUtf8Bytes(value) > MAX_PREF_STRING_BYTES) {
      throw new Error(
        `Preference "${key}" exceeds ${MAX_PREF_STRING_BYTES} byte string limit for chrome.storage.local.`,
      );
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      assertLightweightPreferenceValue(key, item, depth + 1);
    }
    return;
  }
  if (typeof value === 'object') {
    for (const [childKey, childValue] of Object.entries(value as Record<string, unknown>)) {
      assertLightweightPreferenceValue(`${key}.${childKey}`, childValue, depth + 1);
    }
    return;
  }
  throw new Error(`Preference "${key}" contains unsupported value type "${typeof value}".`);
}

export const chromeTabsAdapter = {
  async getActiveTab(): Promise<ActiveTabInfo | null> {
    const api = getChrome();
    const tabs = await api.tabs.query({ active: true, currentWindow: true });
    const tab = tabs[0];
    if (!tab || typeof tab.id !== 'number') return null;
    return {
      id: tab.id,
      windowId: tab.windowId,
      url: tab.url,
      title: tab.title,
      favIconUrl: tab.favIconUrl,
      width: tab.width,
      height: tab.height,
    };
  },

  async getTab(tabId: number): Promise<ActiveTabInfo | null> {
    const api = getChrome();
    try {
      const tab = await api.tabs.get(tabId);
      if (typeof tab.id !== 'number') return null;
      return {
        id: tab.id,
        windowId: tab.windowId,
        url: tab.url,
        title: tab.title,
        favIconUrl: tab.favIconUrl,
        width: tab.width,
        height: tab.height,
      };
    } catch {
      return null;
    }
  },

  async captureVisibleTab(
    windowId: number,
    options: { format?: 'png' | 'jpeg'; quality?: number } = {},
  ): Promise<string> {
    const api = getChrome();
    const format = options.format ?? 'png';
    const captureOpts: chrome.extensionTypes.ImageDetails =
      format === 'jpeg'
        ? { format: 'jpeg', quality: Math.min(100, Math.max(1, Math.round(options.quality ?? 92))) }
        : { format: 'png' };
    return new Promise<string>((resolve, reject) => {
      try {
        const maybePromise = api.tabs.captureVisibleTab(
          windowId,
          captureOpts,
          (dataUrl: string) => {
            const lastError = api.runtime?.lastError;
            if (lastError) {
              reject(new Error(lastError.message ?? 'captureVisibleTab failed.'));
              return;
            }
            resolve(dataUrl);
          },
        ) as unknown;
        if (
          maybePromise !== null &&
          typeof maybePromise === 'object' &&
          'then' in maybePromise &&
          typeof (maybePromise as Promise<string>).then === 'function'
        ) {
          (maybePromise as Promise<string>).then(resolve, reject);
        }
      } catch (err) {
        reject(err);
      }
    });
  },

  async openExtensionPage(path: string, reuseIfOpen = true): Promise<ActiveTabInfo> {
    const api = getChrome();
    const normalized = path.replace(/^\/+/, '');
    const targetUrl = api.runtime.getURL(normalized);
    if (reuseIfOpen) {
      const targetPathname = new URL(targetUrl).pathname;
      const baseQueryUrl = targetUrl.split(/[?#]/)[0] ?? targetUrl;
      const existing = await api.tabs.query({ url: `${baseQueryUrl}*` });
      const first = existing.find((tab) => {
        if (!tab.url || typeof tab.id !== 'number') return false;
        try {
          return new URL(tab.url).pathname === targetPathname;
        } catch {
          return false;
        }
      });
      if (first && typeof first.id === 'number') {
        await api.tabs.update(first.id, { active: true });
        if (typeof first.windowId === 'number') {
          await api.windows.update(first.windowId, { focused: true });
        }
        return {
          id: first.id,
          windowId: first.windowId,
          url: first.url,
          title: first.title,
        };
      }
    }
    const created = await api.tabs.create({ url: targetUrl, active: true });
    if (typeof created.id !== 'number') {
      throw new Error(`Failed to open extension page: ${normalized}`);
    }
    return {
      id: created.id,
      windowId: created.windowId,
      url: created.url,
      title: created.title,
    };
  },
};

export const chromeScriptingAdapter = {
  async executeScriptFiles(tabId: number, files: string[]): Promise<void> {
    const api = getChrome();
    await api.scripting.executeScript({
      target: { tabId },
      files,
    });
  },

  async insertCss(tabId: number, css: string): Promise<void> {
    const api = getChrome();
    await api.scripting.insertCSS({
      target: { tabId },
      css,
    });
  },

  async removeCss(tabId: number, css: string): Promise<void> {
    const api = getChrome();
    await api.scripting.removeCSS({
      target: { tabId },
      css,
    });
  },

  async pingContentScript(tabId: number): Promise<boolean> {
    const api = getChrome();
    try {
      const resp = (await api.tabs.sendMessage(tabId, {
        protocolVersion: 1,
        requestId: `ping-${Date.now()}`,
        type: 'ping',
        payload: {},
      })) as { ok?: boolean; data?: { ready?: boolean } } | undefined;
      return resp?.ok === true && resp?.data?.ready === true;
    } catch {
      return false;
    }
  },
};

export const chromeDownloadsAdapter = {
  async download(options: DownloadOptions): Promise<number> {
    const api = getChrome();
    return api.downloads.download({
      url: options.url,
      filename: options.filename,
      saveAs: options.saveAs ?? false,
      conflictAction: options.conflictAction ?? 'uniquify',
    });
  },
};

/**
 * Lightweight preference-only adapter for chrome.storage.local.
 * Strictly blocks base64 screenshots and oversized blobs (use Dexie/IndexedDB instead).
 */
export const chromePrefsStorageAdapter = {
  async get<T>(key: string): Promise<T | undefined> {
    const api = getChrome();
    const result = await api.storage.local.get(key);
    return result[key] as T | undefined;
  },

  async getMany(keys: string[]): Promise<Record<string, unknown>> {
    const api = getChrome();
    return api.storage.local.get(keys);
  },

  async set<T>(key: string, value: T): Promise<void> {
    assertLightweightPreferenceValue(key, value);
    const serialized = JSON.stringify(value);
    if (serialized !== undefined && estimateUtf8Bytes(serialized) > MAX_PREF_ENTRY_BYTES) {
      throw new Error(
        `Preference "${key}" serialized size exceeds ${MAX_PREF_ENTRY_BYTES} bytes. Store large payloads in IndexedDB.`,
      );
    }
    const api = getChrome();
    await api.storage.local.set({ [key]: value });
  },

  async remove(key: string): Promise<void> {
    const api = getChrome();
    await api.storage.local.remove(key);
  },

  async getBytesInUse(key?: string): Promise<number> {
    const api = getChrome();
    if (typeof api.storage.local.getBytesInUse !== 'function') return 0;
    return key ? api.storage.local.getBytesInUse(key) : api.storage.local.getBytesInUse();
  },
};

export const chromeOffscreenAdapter = {
  async hasDocument(documentUrl?: string): Promise<boolean> {
    const api = getChrome();
    if (typeof api.runtime.getContexts === 'function') {
      const contexts = await api.runtime.getContexts({
        contextTypes: [api.runtime.ContextType.OFFSCREEN_DOCUMENT],
        ...(documentUrl ? { documentUrls: [documentUrl] } : {}),
      });
      return contexts.length > 0;
    }
    if (typeof api.offscreen?.hasDocument === 'function') {
      return api.offscreen.hasDocument();
    }
    return false;
  },

  async createDocument(params: {
    url: string;
    reasons: chrome.offscreen.Reason[];
    justification: string;
  }): Promise<void> {
    const api = getChrome();
    await api.offscreen.createDocument(params);
  },

  async closeDocument(): Promise<void> {
    const api = getChrome();
    await api.offscreen.closeDocument();
  },
};

export const chromeCommandsAdapter = {
  async getAll(): Promise<ChromeCommandInfo[]> {
    const api = getChrome();
    if (!api.commands?.getAll) return [];
    const commands = await api.commands.getAll();
    return commands
      .filter((cmd): cmd is chrome.commands.Command & { name: string } => Boolean(cmd.name))
      .map((cmd) => ({
        name: cmd.name,
        description: cmd.description,
        shortcut: cmd.shortcut || undefined,
      }));
  },

  async findConflicts(): Promise<Array<{ shortcut: string; commands: string[] }>> {
    const all = await this.getAll();
    const byShortcut = new Map<string, string[]>();
    for (const cmd of all) {
      if (!cmd.shortcut) continue;
      const list = byShortcut.get(cmd.shortcut) ?? [];
      list.push(cmd.name);
      byShortcut.set(cmd.shortcut, list);
    }
    const conflicts: Array<{ shortcut: string; commands: string[] }> = [];
    for (const [shortcut, commands] of byShortcut.entries()) {
      if (commands.length > 1) {
        conflicts.push({ shortcut, commands });
      }
    }
    return conflicts;
  },

  openShortcutsPage(): Promise<ActiveTabInfo> {
    return chromeTabsAdapter.openExtensionPage('options.html#shortcuts', true).catch(async () => {
      const api = getChrome();
      const created = await api.tabs.create({ url: 'chrome://extensions/shortcuts', active: true });
      return {
        id: created.id ?? -1,
        windowId: created.windowId,
        url: created.url,
        title: created.title,
      };
    });
  },
};

export const chromeDebuggerAdapter = {
  async getTargets(): Promise<chrome.debugger.TargetInfo[]> {
    const api = getChrome();
    if (!api.debugger?.getTargets) return [];
    return api.debugger.getTargets();
  },

  async detach(tabId: number): Promise<void> {
    const api = getChrome();
    if (!api.debugger?.detach) return;
    await api.debugger.detach({ tabId });
  },

  async detachAllAttached(): Promise<number> {
    const api = getChrome();
    if (!api.debugger?.getTargets || !api.debugger?.detach) return 0;
    const targets = await api.debugger.getTargets();
    let detached = 0;
    for (const target of targets) {
      if (target.attached && typeof target.tabId === 'number') {
        try {
          await api.debugger.detach({ tabId: target.tabId });
          detached += 1;
        } catch {
          // Ignore already-detached or inaccessible targets during startup recovery.
        }
      }
    }
    return detached;
  },
};

export { assertLightweightPreferenceValue };
