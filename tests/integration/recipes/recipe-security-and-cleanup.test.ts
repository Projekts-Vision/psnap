import { describe, expect, it, vi } from 'vitest';
import type { CaptureResult } from '@/domain/capture';
import {
  createDefaultRecipe,
  parseCaptureRecipeJson,
  sanitizeCssSelector,
  validateCaptureRecipe,
  validateFilenamePattern,
} from '@/features/recipes/RecipeValidator';
import { executeCaptureRecipe } from '@/features/recipes/RecipeRunner';

function makeCaptureResult(): CaptureResult {
  return {
    captureId: 'cap-1',
    assetIds: ['asset-1'],
    sourceUrl: 'https://example.com/pricing',
    sourceTitle: 'Pricing',
    cssDimensions: { width: 1280, height: 720 },
    pixelDimensions: { width: 2560, height: 1440 },
    devicePixelRatio: 2,
    strategy: 'viewport',
    createdAt: Date.now(),
    durationMs: 120,
    warnings: [],
  };
}

describe('Capture Recipes — validation & guaranteed finally cleanup', () => {
  it('rejects arbitrary JS keys, functions, script tags, javascript: URLs, and unsafe selectors', () => {
    const base = createDefaultRecipe({ name: 'Docs Capture' });
    expect(validateCaptureRecipe(base).ok).toBe(true);

    expect(validateCaptureRecipe({ ...base, script: 'alert(1)' }).ok).toBe(false);
    expect(validateCaptureRecipe({ ...base, eval: 'window.location="https://evil"' }).ok).toBe(
      false,
    );
    expect(validateCaptureRecipe({ ...base, hook: () => 'x' }).ok).toBe(false);
    expect(
      validateCaptureRecipe({
        ...base,
        pageAdjustments: { hiddenSelectors: ['div[onclick="alert(1)"]'], freezeAnimations: true },
      }).ok,
    ).toBe(false);

    expect(sanitizeCssSelector('.cookie-banner').ok).toBe(true);
    expect(sanitizeCssSelector('javascript:alert(1)').ok).toBe(false);
    expect(sanitizeCssSelector('.a { background: url(https://evil/x) }').ok).toBe(false);
    expect(sanitizeCssSelector('<script>alert(1)</script>').ok).toBe(false);
    expect(sanitizeCssSelector('.unclosed[attr').ok).toBe(false);
    expect(validateFilenamePattern('../escape/{date}')).not.toBeNull();
    expect(validateFilenamePattern('https://evil.com/out')).not.toBeNull();
    expect(parseCaptureRecipeJson('{"script":"alert(1)"}').ok).toBe(false);
  });

  it('refuses non-user-initiated execution', async () => {
    const recipe = createDefaultRecipe({ name: 'Auto Attempt' });
    await expect(
      executeCaptureRecipe({
        recipe,
        tabId: 1,
        userInitiated: false,
        hooks: {
          getPageUrl: async () => 'https://example.com',
          executeCapture: async () => makeCaptureResult(),
        },
      }),
    ).rejects.toThrow(/explicit user action/i);
  });

  it('restores hidden selectors, frozen animations, viewport, and detaches debugger in LIFO order on mid-recipe failure', async () => {
    const callOrder: string[] = [];
    const recipe = createDefaultRecipe({
      name: 'Failing Mid-Recipe',
      capture: {
        mode: 'custom-viewport',
        viewportPresetId: 'desktop-1440x900',
        delayMs: 0,
        scaleFactor: 2,
      },
      pageAdjustments: {
        hiddenSelectors: ['.cookie-banner', '.chat-widget'],
        freezeAnimations: true,
      },
      composition: { brandKitId: 'kit-1' },
      export: { format: 'png', filenamePattern: '{domain}-{mode}-{date}' },
    });

    await expect(
      executeCaptureRecipe({
        recipe,
        tabId: 42,
        userInitiated: true,
        hooks: {
          getPageUrl: async () => 'https://example.com/app',
          applyViewport: async () => {
            callOrder.push('applyViewport');
            return {
              restore: async () => {
                callOrder.push('restoreViewport');
              },
            };
          },
          applyPageAdjustments: async () => {
            callOrder.push('applyAdjustments');
            return {
              restore: async () => {
                callOrder.push('restoreAdjustments');
              },
            };
          },
          detachDebugger: async () => {
            callOrder.push('detachDebugger');
          },
          executeCapture: async () => {
            callOrder.push('executeCapture:throw');
            throw new Error('Synthetic mid-capture failure');
          },
        },
      }),
    ).rejects.toThrow('Synthetic mid-capture failure');

    expect(callOrder).toEqual([
      'applyViewport',
      'applyAdjustments',
      'executeCapture:throw',
      'restoreAdjustments',
      'restoreViewport',
      'detachDebugger',
    ]);
  });

  it('restores page state and detaches debugger when aborted via AbortSignal', async () => {
    const controller = new AbortController();
    const restoreAdj = vi.fn();
    const detachDebugger = vi.fn();
    const recipe = createDefaultRecipe({
      name: 'Abortable Recipe',
      capture: { mode: 'viewport', viewportPresetId: 'mobile-390x844', delayMs: 0, scaleFactor: 2 },
      pageAdjustments: { hiddenSelectors: ['.toast'], freezeAnimations: true },
    });

    await expect(
      executeCaptureRecipe({
        recipe,
        tabId: 7,
        userInitiated: true,
        signal: controller.signal,
        hooks: {
          getPageUrl: async () => 'https://example.com',
          applyViewport: async () => ({ restore: async () => undefined }),
          applyPageAdjustments: async () => ({ restore: restoreAdj }),
          detachDebugger,
          executeCapture: async () => {
            controller.abort();
            return new Promise<CaptureResult>(() => undefined);
          },
        },
      }),
    ).rejects.toThrow(/cancelled/i);

    expect(restoreAdj).toHaveBeenCalledTimes(1);
    expect(detachDebugger).toHaveBeenCalledWith(7);
  });

  it('rejects restricted chrome:// pages before applying any viewport or adjustments', async () => {
    const applyViewport = vi.fn();
    const applyAdjustments = vi.fn();
    const recipe = createDefaultRecipe({
      name: 'Restricted Check',
      capture: {
        mode: 'viewport',
        viewportPresetId: 'desktop-1280x720',
        delayMs: 0,
        scaleFactor: 1,
      },
      pageAdjustments: { hiddenSelectors: ['.banner'], freezeAnimations: true },
    });

    await expect(
      executeCaptureRecipe({
        recipe,
        tabId: 1,
        userInitiated: true,
        hooks: {
          getPageUrl: async () => 'chrome://extensions',
          applyViewport,
          applyPageAdjustments: applyAdjustments,
          executeCapture: async () => makeCaptureResult(),
        },
      }),
    ).rejects.toThrow();

    expect(applyViewport).not.toHaveBeenCalled();
    expect(applyAdjustments).not.toHaveBeenCalled();
  });
});
