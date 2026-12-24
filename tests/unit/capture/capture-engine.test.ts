import { describe, expect, it, vi } from 'vitest';
import {
  CaptureEngine,
  createDefaultStrategyRegistry,
  StrategyRegistry,
} from '@/capture/coordinator';
import type { CaptureRequest, CaptureStrategy, StrategyDependencies } from '@/capture/strategies';
import { PSNAP_ERROR_CODES, PSnapError } from '@/shared';

function makeStubDeps(): StrategyDependencies {
  return {
    browser: {
      captureVisibleTab: vi.fn(),
      getTabInfo: vi.fn(async (tabId: number) => ({ tabId })),
      persistAsset: vi.fn(),
    },
    content: {
      getPageMetrics: vi.fn(),
      waitForPageSettle: vi.fn(),
      scrollTo: vi.fn(),
      getElementInfo: vi.fn(),
      scrollElementIntoView: vi.fn(),
      getContainerInfo: vi.fn(),
      scrollContainerTo: vi.fn(),
      applyCleanCapture: vi.fn(),
      setFixedElementsHidden: vi.fn(),
      hideOverlay: vi.fn(),
      restoreOverlay: vi.fn(),
      restorePage: vi.fn(),
      saveScrollTree: vi.fn(),
      restoreScrollTree: vi.fn(),
    },
  };
}

describe('StrategyRegistry & CaptureEngine', () => {
  it('registers all 8 default strategies and replaces duplicates by id', async () => {
    const registry = createDefaultStrategyRegistry(makeStubDeps());
    expect(registry.list()).toHaveLength(8);
    expect(registry.get('full-page')?.id).toBe('full-page');

    const resolved = await registry.resolve({
      id: 'r1',
      tabId: 1,
      mode: 'viewport',
      destination: 'studio',
    });
    expect(resolved?.id).toBe('viewport');

    const replacement: CaptureStrategy = {
      id: 'viewport',
      supports: async () => true,
      capture: vi.fn(),
    };
    registry.register(replacement);
    expect(registry.list()).toHaveLength(8);
    expect(registry.get('viewport')).toBe(replacement);
  });

  it('runs lifecycle transitions, collects warnings, and executes LIFO cleanup on success', async () => {
    const statuses: string[] = [];
    const cleanupOrder: string[] = [];
    const strategy: CaptureStrategy = {
      id: 'stub',
      supports: async (req) => req.mode === 'viewport',
      capture: async (req, ctx) => {
        (ctx as { registerCleanup?: (fn: () => void) => void }).registerCleanup?.(() => {
          cleanupOrder.push('first');
        });
        (ctx as { registerCleanup?: (fn: () => void) => void }).registerCleanup?.(() => {
          cleanupOrder.push('second');
        });
        ctx.emitWarning({
          code: 'DYNAMIC_CONTENT',
          message: 'Dynamic page',
          recoverable: true,
        });
        ctx.emitWarning({
          code: 'DYNAMIC_CONTENT',
          message: 'Dynamic page',
          recoverable: true,
        });
        ctx.reportProgress({
          status: 'capturing',
          phase: 'capturing',
          percent: 50,
        });
        return {
          captureId: req.id,
          assetIds: ['a1'],
          cssDimensions: { width: 800, height: 600 },
          pixelDimensions: { width: 800, height: 600 },
          devicePixelRatio: 1,
          strategy: 'stub',
          createdAt: ctx.now(),
          durationMs: 5,
          warnings: [],
        };
      },
    };

    const registry = new StrategyRegistry().register(strategy);
    const engine = new CaptureEngine({
      registry,
      onStatusChange: (_id, status) => statuses.push(status),
    });

    const result = await engine.execute({
      id: 'eng-1',
      tabId: 1,
      mode: 'viewport',
      destination: 'studio',
    });

    expect(result.assetIds).toEqual(['a1']);
    expect(cleanupOrder).toEqual(['second', 'first']);
    expect(statuses).toContain('preparing');
    expect(statuses).toContain('completed');
    expect(engine.getActiveCaptureIds()).toHaveLength(0);
  });

  it('rejects duplicate active capture id, invalid requests, and unsupported modes', async () => {
    let release!: () => void;
    const hold = new Promise<void>((r) => {
      release = r;
    });
    const registry = new StrategyRegistry().register({
      id: 'slow',
      supports: async (req) => req.mode === 'viewport',
      capture: async (req, ctx) => {
        await hold;
        return {
          captureId: req.id,
          assetIds: [],
          cssDimensions: { width: 1, height: 1 },
          pixelDimensions: { width: 1, height: 1 },
          devicePixelRatio: 1,
          strategy: 'slow',
          createdAt: ctx.now(),
          durationMs: 1,
          warnings: [],
        };
      },
    });
    const engine = new CaptureEngine({ registry });

    await expect(
      engine.execute({ id: '', tabId: 1, mode: 'viewport', destination: 'studio' }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof PSnapError && err.code === PSNAP_ERROR_CODES.VALIDATION_FAILED,
    );

    const req: CaptureRequest = { id: 'busy-1', tabId: 1, mode: 'viewport', destination: 'studio' };
    const handle = engine.start(req);
    await expect(engine.execute(req)).rejects.toSatisfy(
      (err: unknown) => err instanceof PSnapError && err.code === PSNAP_ERROR_CODES.TAB_BUSY,
    );
    release();
    await handle.promise;

    await expect(
      engine.execute({ id: 'unsup', tabId: 1, mode: 'full-page', destination: 'studio' }),
    ).rejects.toThrow(/No capture strategy|unsupported/i);
  });

  it('cancels running captures via handle.cancel() or engine.cancel() and still runs cleanup', async () => {
    const cleaned = vi.fn();
    const registry = new StrategyRegistry().register({
      id: 'cancellable',
      supports: async () => true,
      capture: async (_req, ctx, signal) => {
        (ctx as { registerCleanup?: (fn: () => void) => void }).registerCleanup?.(cleaned);
        if (signal.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        await new Promise<void>((_, reject) => {
          signal.addEventListener(
            'abort',
            () => reject(new DOMException('Aborted', 'AbortError')),
            {
              once: true,
            },
          );
        });
        throw new Error('unreachable');
      },
    });

    const engine = new CaptureEngine({ registry });
    const handle = engine.start({
      id: 'cancel-me',
      tabId: 2,
      mode: 'viewport',
      destination: 'studio',
    });

    expect(engine.cancel('missing')).toBe(false);
    expect(engine.cancel('cancel-me')).toBe(true);
    await expect(handle.promise).rejects.toBeDefined();
    expect(cleaned).toHaveBeenCalledTimes(1);
    expect(engine.getActiveCaptureIds()).toHaveLength(0);
  });

  it('transitions to failed and still executes cleanup when a strategy throws', async () => {
    const cleaned = vi.fn();
    const statuses: string[] = [];
    const registry = new StrategyRegistry().register({
      id: 'boom',
      supports: async () => true,
      capture: async (_req, ctx) => {
        (ctx as { registerCleanup?: (fn: () => void) => void }).registerCleanup?.(cleaned);
        throw new Error('strategy exploded');
      },
    });
    const engine = new CaptureEngine({
      registry,
      onStatusChange: (_id, status) => statuses.push(status),
    });

    await expect(
      engine.execute({ id: 'fail-me', tabId: 3, mode: 'viewport', destination: 'studio' }),
    ).rejects.toThrow('strategy exploded');
    expect(cleaned).toHaveBeenCalledTimes(1);
    expect(statuses).toContain('failed');
    expect(engine.getActiveCaptureIds()).toHaveLength(0);
  });

  it('handles pre-aborted signals, interrupted errors, and non-fatal cleanup errors with warnings', async () => {
    const statuses: string[] = [];
    const progressEvents: number[] = [];
    const registry = new StrategyRegistry().register({
      id: 'warn-cleanup',
      supports: async () => true,
      capture: async (req, ctx) => {
        (ctx as { registerCleanup?: (fn: () => void) => void }).registerCleanup?.(() => {
          throw new Error('scroll restore partial');
        });
        ctx.reportProgress({ status: 'capturing', phase: 'tile', percent: 50 });
        await ctx.getTabInfo(req.tabId);
        return {
          captureId: req.id,
          assetIds: ['a1'],
          cssDimensions: { width: 10, height: 10 },
          pixelDimensions: { width: 10, height: 10 },
          devicePixelRatio: 1,
          strategy: 'warn-cleanup',
          createdAt: ctx.now(),
          durationMs: 1,
          warnings: [],
        };
      },
    });
    const engine = new CaptureEngine({
      registry,
      onStatusChange: (_id, status) => statuses.push(status),
      onProgress: (ev) => progressEvents.push(ev.percent),
    });

    const ok = await engine.execute({
      id: 'warn-1',
      tabId: 1,
      mode: 'viewport',
      destination: 'studio',
    });
    expect(ok.warnings.some((w) => w.code === 'SCROLL_RESTORE_PARTIAL')).toBe(true);
    expect(progressEvents).toEqual([50]);

    const preAborted = new AbortController();
    preAborted.abort();
    await expect(
      engine.execute(
        { id: 'pre-abort', tabId: 2, mode: 'viewport', destination: 'studio' },
        preAborted.signal,
      ),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof PSnapError && err.code === PSNAP_ERROR_CODES.CAPTURE_CANCELLED,
    );

    const interruptedReg = new StrategyRegistry().register({
      id: 'interrupt',
      supports: async () => true,
      capture: async () => {
        throw new PSnapError({
          code: PSNAP_ERROR_CODES.CAPTURE_INTERRUPTED,
          message: 'worker restarted',
          recoverable: true,
        });
      },
    });
    const interruptedEngine = new CaptureEngine({
      registry: interruptedReg,
      onStatusChange: (_id, status) => statuses.push(status),
    });
    await expect(
      interruptedEngine.execute({
        id: 'int-1',
        tabId: 4,
        mode: 'viewport',
        destination: 'studio',
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof PSnapError && err.code === PSNAP_ERROR_CODES.CAPTURE_INTERRUPTED,
    );
    expect(statuses).toContain('interrupted');
  });
});
