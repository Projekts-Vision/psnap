import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CommandRegistry,
  CORE_COMMANDS,
  fuzzyScore,
  mapChromeCommandToActionId,
} from '@/application/commands';
import { OffscreenBridge } from '@/application/orchestration/OffscreenBridge';
import { routeCaptureDestination } from '@/application/use-cases/destination';
import { runCaptureRecipe, validateCaptureRecipe } from '@/application/use-cases/recipeRunner';
import type { CaptureResult } from '@/domain/capture';
import { detectBrowserCapabilities } from '@/platform/capabilities';
import {
  assertLightweightPreferenceValue,
  chromeCommandsAdapter,
  chromeDebuggerAdapter,
  chromeDownloadsAdapter,
  chromeOffscreenAdapter,
  chromePrefsStorageAdapter,
  chromeScriptingAdapter,
  chromeTabsAdapter,
  MAX_PREF_STRING_BYTES,
} from '@/platform/chrome';
import { PSNAP_ERROR_CODES, PSnapError } from '@/shared';

function makeCaptureResult(overrides: Partial<CaptureResult> = {}): CaptureResult {
  return {
    captureId: 'cap-1',
    assetIds: ['asset-1'],
    sourceUrl: 'https://example.test/app',
    sourceTitle: 'Example App',
    cssDimensions: { width: 1200, height: 800 },
    pixelDimensions: { width: 1200, height: 800 },
    devicePixelRatio: 1,
    strategy: 'viewport',
    createdAt: 1000,
    durationMs: 25,
    warnings: [],
    ...overrides,
  };
}

function makeValidRecipe() {
  return {
    schemaVersion: 1,
    id: 'rec-1',
    name: 'Full Page Docs',
    capture: { mode: 'full-page', viewportPresetId: 'desktop-1440', delayMs: 0, scaleFactor: 2 },
    pageAdjustments: { hiddenSelectors: ['.cookie-banner'], freezeAnimations: true },
    composition: { brandKitId: 'kit-1' },
    export: { format: 'png', filenamePattern: '{domain}-{mode}' },
    createdAt: 1000,
    updatedAt: 1000,
  };
}

describe('application/commands registry', () => {
  it('ranks exact, prefix, word, substring, and subsequence fuzzy matches', () => {
    expect(fuzzyScore('', 'Anything')).toBe(1);
    expect(fuzzyScore('studio', 'studio')).toBe(120);
    expect(fuzzyScore('cap', 'Capture Area')).toBe(95);
    expect(fuzzyScore('area', 'Capture Area')).toBe(80);
    expect(fuzzyScore('pture', 'Capture Area')).toBeGreaterThan(0);
    expect(fuzzyScore('cpr', 'Capture')).toBeGreaterThan(0);
    expect(fuzzyScore('zzzz', 'Capture Area')).toBe(0);
  });

  it('registers, unregisters, boosts recent, disables on restricted pages, and maps chrome commands', () => {
    const reg = new CommandRegistry(CORE_COMMANDS, 3);
    expect(reg.listAll().length).toBeGreaterThanOrEqual(14);
    expect(mapChromeCommandToActionId('capture-visible')).toBe('capture.visible');
    expect(mapChromeCommandToActionId('missing')).toBeUndefined();

    reg.register({
      id: 'custom.cmd',
      label: 'Custom Snap',
      description: 'Run custom action',
      category: 'tools',
      keywords: ['custom'],
      iconName: 'Sparkles',
      isVisible: (ctx) => ctx.surface === 'studio',
    });
    expect(reg.get('custom.cmd')?.label).toBe('Custom Snap');
    expect(
      reg.search('custom', { surface: 'popup' }).some((r) => r.command.id === 'custom.cmd'),
    ).toBe(false);
    expect(
      reg.search('custom', { surface: 'studio' }).some((r) => r.command.id === 'custom.cmd'),
    ).toBe(true);

    reg.recordRecent('capture.region');
    reg.recordRecent('unknown.id');
    expect(reg.getRecentIds()).toEqual(['capture.region']);
    reg.setRecentIds(['nav.studio', 'bad-id', 'nav.library']);
    expect(reg.getRecentIds()).toEqual(['nav.studio', 'nav.library']);

    const restricted = reg.search('visible', { surface: 'popup', isRestrictedPage: true });
    expect(restricted[0]?.disabled).toBe(true);
    expect(restricted[0]?.disabledReason).toContain('Restricted');

    reg.unregister('custom.cmd');
    expect(reg.get('custom.cmd')).toBeUndefined();
  });
});

describe('application/use-cases destination routing', () => {
  it('routes studio, library, clipboard success/fallback, missing blob, and download', async () => {
    vi.useFakeTimers();
    const res = makeCaptureResult();

    const studio = await routeCaptureDestination('studio', res, {
      openStudio: async () => ({ id: 10 }),
    });
    expect(studio).toEqual({ destination: 'studio', completed: true, openedTabId: 10 });

    const lib = await routeCaptureDestination('library', res, {
      openLibrary: async () => ({ id: 11 }),
    });
    expect(lib).toEqual({ destination: 'library', completed: true, openedTabId: 11 });

    const missing = await routeCaptureDestination('download', res, {});
    expect(missing.completed).toBe(false);

    const noBlob = await routeCaptureDestination('clipboard', res, {
      getAssetBlob: async () => null,
    });
    expect(noBlob.completed).toBe(false);

    const clipOk = await routeCaptureDestination('clipboard', res, {
      getAssetBlob: async () => new Blob(['png'], { type: 'image/png' }),
      writeClipboardPng: async () => undefined,
    });
    expect(clipOk.completed).toBe(true);

    const clipFail = await routeCaptureDestination('clipboard', res, {
      getAssetBlob: async () => new Blob(['png'], { type: 'image/png' }),
      writeClipboardPng: async () => {
        throw new Error('denied');
      },
    });
    expect(clipFail.completed).toBe(false);
    expect(clipFail.fallbackUsed).toBe(true);

    const revoke = vi.fn();
    const dl = await routeCaptureDestination('download', res, {
      getAssetBlob: async () => new Blob(['png'], { type: 'image/png' }),
      createObjectUrl: () => 'blob:mock-1',
      revokeObjectUrl: revoke,
      downloadUrl: async () => 77,
    });
    expect(dl).toEqual({ destination: 'download', completed: true, downloadId: 77 });
    vi.advanceTimersByTime(10_500);
    expect(revoke).toHaveBeenCalledWith('blob:mock-1');
    vi.useRealTimers();
  });
});

describe('application/use-cases recipeRunner', () => {
  it('rejects non-user-initiated runs and invalid recipes with arbitrary JS', async () => {
    expect(() => validateCaptureRecipe({ bad: true })).toThrow(PSnapError);
    await expect(
      runCaptureRecipe({
        recipe: makeValidRecipe(),
        tabId: 1,
        userInitiated: false,
        hooks: {
          getPageUrl: async () => 'https://example.test',
          executeCapture: async () => makeCaptureResult(),
        },
      }),
    ).rejects.toSatisfy(
      (e: unknown) => e instanceof PSnapError && e.code === PSNAP_ERROR_CODES.VALIDATION_FAILED,
    );
  });

  it('runs full recipe flow and guarantees LIFO cleanup + debugger detach on failure', async () => {
    const order: string[] = [];
    const ok = await runCaptureRecipe({
      recipe: makeValidRecipe(),
      tabId: 5,
      userInitiated: true,
      hooks: {
        getPageUrl: async () => 'https://example.test/docs',
        applyViewport: async () => ({ restore: () => void order.push('vp-restore') }),
        applyPageAdjustments: async () => ({ restore: () => void order.push('adj-restore') }),
        detachDebugger: async () => void order.push('detach'),
        executeCapture: async () => makeCaptureResult(),
        compose: async () => ({ projectId: 'proj-9' }),
        exportResult: async () => void order.push('export'),
      },
    });
    expect(ok.projectId).toBe('proj-9');
    expect(ok.filename.endsWith('.png')).toBe(true);
    expect(order).toEqual(['export', 'adj-restore', 'vp-restore', 'detach']);

    const failOrder: string[] = [];
    await expect(
      runCaptureRecipe({
        recipe: makeValidRecipe(),
        tabId: 6,
        userInitiated: true,
        hooks: {
          getPageUrl: async () => 'https://example.test/fail',
          applyViewport: async () => ({
            restore: () => {
              failOrder.push('vp-throw');
              throw new Error('vp restore err');
            },
          }),
          applyPageAdjustments: async () => ({
            restore: () => void failOrder.push('adj-restore'),
          }),
          detachDebugger: async () => void failOrder.push('detach'),
          executeCapture: async () => {
            throw new Error('capture exploded');
          },
        },
      }),
    ).rejects.toThrow('capture exploded');
    expect(failOrder).toEqual(['adj-restore', 'vp-throw', 'detach']);
  });
});

describe('OffscreenBridge', () => {
  it('guards single offscreen instance, handles concurrent create races, and respects leases', async () => {
    let exists = false;
    const createDocument = vi.fn(async () => {
      exists = true;
    });
    const closeDocument = vi.fn(async () => {
      exists = false;
    });
    const bridge = new OffscreenBridge({
      adapter: {
        hasDocument: async () => exists,
        createDocument,
        closeDocument,
      },
      getUrl: (p) => `chrome-extension://id/${p}`,
    });

    await bridge.withDocument(
      async () => {
        expect(bridge.getActiveLeaseCount()).toBe(1);
        expect(await bridge.closeIfIdle()).toBe(false);
      },
      { closeWhenIdle: true },
    );
    expect(createDocument).toHaveBeenCalledTimes(1);
    expect(closeDocument).toHaveBeenCalledTimes(1);
    expect(await bridge.closeIfIdle()).toBe(false);

    // Concurrent race where create throws because another context opened it first
    const raceBridge = new OffscreenBridge({
      adapter: {
        hasDocument: vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true),
        createDocument: vi.fn(async () => {
          throw new Error('Only a single offscreen document may be created.');
        }),
        closeDocument: vi.fn(async () => undefined),
      },
      getUrl: (p) => p,
    });
    await expect(raceBridge.ensureOpen()).resolves.toBeUndefined();
  });
});

describe('platform/chrome adapters & capabilities', () => {
  const originalChrome = (globalThis as { chrome?: unknown }).chrome;

  afterEach(() => {
    (globalThis as { chrome?: unknown }).chrome = originalChrome;
  });

  it('rejects data URLs, huge base64, oversized strings, and deep nesting in prefs storage', async () => {
    expect(() => assertLightweightPreferenceValue('img', 'data:image/png;base64,abc')).toThrow(
      /IndexedDB/,
    );
    expect(() => assertLightweightPreferenceValue('b64', 'A'.repeat(8500))).toThrow(/base64/);
    expect(() =>
      assertLightweightPreferenceValue('big', '!'.repeat(MAX_PREF_STRING_BYTES + 10)),
    ).toThrow(/limit/);
    let deep: unknown = 'leaf';
    for (let i = 0; i < 10; i++) deep = { nested: deep };
    expect(() => assertLightweightPreferenceValue('deep', deep)).toThrow(/depth/);
    expect(() => assertLightweightPreferenceValue('fn', () => undefined)).toThrow(/unsupported/);
  });

  it('exercises mocked chrome adapters and capability detection', async () => {
    const store = new Map<string, unknown>();
    (globalThis as { chrome?: unknown }).chrome = {
      runtime: {
        getURL: (p: string) => `chrome-extension://ext/${p}`,
        getContexts: vi.fn(async () => []),
        ContextType: { OFFSCREEN_DOCUMENT: 'OFFSCREEN_DOCUMENT' },
      },
      tabs: {
        query: vi.fn(async () => [
          { id: 1, windowId: 2, url: 'chrome-extension://ext/studio.html', title: 'Hi' },
        ]),
        get: vi.fn(async () => ({ id: 1, windowId: 2, url: 'https://example.test' })),
        update: vi.fn(async () => undefined),
        create: vi.fn(async () => ({
          id: 9,
          windowId: 2,
          url: 'chrome-extension://ext/options.html',
        })),
        sendMessage: vi.fn(async () => ({ ok: true, data: { ready: true } })),
        captureVisibleTab: vi.fn((_w, _o, cb) => cb('data:image/png;base64,ok')),
      },
      windows: { update: vi.fn(async () => undefined) },
      scripting: {
        executeScript: vi.fn(async () => undefined),
        insertCSS: vi.fn(async () => undefined),
        removeCSS: vi.fn(async () => undefined),
      },
      downloads: { download: vi.fn(async () => 42) },
      storage: {
        local: {
          get: vi.fn(async (k: string | string[]) => {
            if (Array.isArray(k)) return Object.fromEntries(k.map((key) => [key, store.get(key)]));
            return { [k]: store.get(k) };
          }),
          set: vi.fn(async (obj: Record<string, unknown>) => {
            for (const [k, v] of Object.entries(obj)) store.set(k, v);
          }),
          remove: vi.fn(async (k: string) => void store.delete(k)),
          getBytesInUse: vi.fn(async () => 128),
        },
      },
      offscreen: {
        hasDocument: vi.fn(async () => false),
        createDocument: vi.fn(async () => undefined),
        closeDocument: vi.fn(async () => undefined),
      },
      commands: {
        getAll: vi.fn(async () => [
          { name: 'a', shortcut: 'Alt+Shift+V' },
          { name: 'b', shortcut: 'Alt+Shift+V' },
        ]),
      },
      debugger: {
        getTargets: vi.fn(async () => [{ attached: true, tabId: 5 }]),
        detach: vi.fn(async () => undefined),
      },
      permissions: { contains: vi.fn(async () => true) },
    };

    const caps = detectBrowserCapabilities();
    expect(caps.captureVisibleTab).toBe(true);
    expect(caps.chromeDownloads).toBe(true);
    expect(caps.chromeScripting).toBe(true);
    expect(caps.chromePermissions).toBe(true);
    expect(caps.offscreenDocument).toBe(true);

    expect((await chromeTabsAdapter.getActiveTab())?.id).toBe(1);
    expect((await chromeTabsAdapter.getTab(1))?.id).toBe(1);
    expect(await chromeTabsAdapter.captureVisibleTab(2, { format: 'jpeg', quality: 80 })).toContain(
      'data:image/png',
    );
    expect((await chromeTabsAdapter.openExtensionPage('/studio.html', true)).id).toBe(1);
    expect((await chromeTabsAdapter.openExtensionPage('/new.html', false)).id).toBe(9);

    await chromeScriptingAdapter.executeScriptFiles(1, ['content.js']);
    await chromeScriptingAdapter.insertCss(1, 'body{}');
    await chromeScriptingAdapter.removeCss(1, 'body{}');
    expect(await chromeScriptingAdapter.pingContentScript(1)).toBe(true);

    expect(await chromeDownloadsAdapter.download({ url: 'blob:1', filename: 'shot.png' })).toBe(42);

    await chromePrefsStorageAdapter.set('theme', 'dark');
    expect(await chromePrefsStorageAdapter.get('theme')).toBe('dark');
    expect((await chromePrefsStorageAdapter.getMany(['theme'])).theme).toBe('dark');
    expect(await chromePrefsStorageAdapter.getBytesInUse('theme')).toBe(128);
    await chromePrefsStorageAdapter.remove('theme');

    expect(await chromeOffscreenAdapter.hasDocument('chrome-extension://ext/offscreen.html')).toBe(
      false,
    );
    await chromeOffscreenAdapter.createDocument({
      url: 'offscreen.html',
      reasons: ['BLOBS' as chrome.offscreen.Reason],
      justification: 'test',
    });
    await chromeOffscreenAdapter.closeDocument();

    const conflicts = await chromeCommandsAdapter.findConflicts();
    expect(conflicts).toEqual([{ shortcut: 'Alt+Shift+V', commands: ['a', 'b'] }]);

    expect(await chromeDebuggerAdapter.detachAllAttached()).toBe(1);
    await chromeDebuggerAdapter.detach(5);
  });
});
