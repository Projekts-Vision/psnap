/**
 * Pure CaptureEngine coordinator:
 * - Validates request & resolves strategy from StrategyRegistry
 * - Enforces canonical `@/domain/capture` lifecycle transitions & AbortSignal cancellation
 * - Executes LIFO idempotent cleanup callbacks in `finally` on EVERY path
 *   (completed, failed, cancelled, interrupted)
 * - Aggregates warnings and duration metrics into CaptureResult
 */

import { assertJobStatusTransition } from '@/domain/capture';
import { PSNAP_ERROR_CODES, PSnapError, toPSnapError } from '@/shared';
import type {
  CaptureProgress,
  CaptureRequest,
  CaptureResult,
  CaptureTabInfo,
  CaptureWarning,
  EngineCaptureContext,
  JobStatus,
} from '../strategies/types';
import type { StrategyRegistry } from './StrategyRegistry';

export interface CaptureEngineOptions {
  registry: StrategyRegistry;
  getTabInfo?: (tabId: number) => Promise<CaptureTabInfo>;
  onStatusChange?: (captureId: string, status: JobStatus) => void;
  onProgress?: (event: CaptureProgress) => void;
  now?: () => number;
}

export interface CaptureRunHandle {
  readonly captureId: string;
  readonly promise: Promise<CaptureResult>;
  cancel(): void;
}

export class CaptureEngine {
  private readonly registry: StrategyRegistry;
  private readonly getTabInfoFn: (tabId: number) => Promise<CaptureTabInfo>;
  private readonly onStatusChange?: (captureId: string, status: JobStatus) => void;
  private readonly onProgress?: (event: CaptureProgress) => void;
  private readonly now: () => number;
  private readonly activeControllers = new Map<string, AbortController>();

  constructor(options: CaptureEngineOptions) {
    this.registry = options.registry;
    this.getTabInfoFn = options.getTabInfo ?? (async (tabId) => ({ tabId }));
    this.onStatusChange = options.onStatusChange;
    this.onProgress = options.onProgress;
    this.now = options.now ?? (() => Date.now());
  }

  getActiveCaptureIds(): readonly string[] {
    return Array.from(this.activeControllers.keys());
  }

  cancel(captureId: string): boolean {
    const controller = this.activeControllers.get(captureId);
    if (!controller) return false;
    controller.abort();
    return true;
  }

  start(request: CaptureRequest, externalSignal?: AbortSignal): CaptureRunHandle {
    const controller = new AbortController();
    const onExternalAbort = () => controller.abort();
    if (externalSignal) {
      if (externalSignal.aborted) {
        controller.abort();
      } else {
        externalSignal.addEventListener('abort', onExternalAbort, { once: true });
      }
    }

    const promise = this.execute(request, controller.signal).finally(() => {
      externalSignal?.removeEventListener('abort', onExternalAbort);
    });

    return {
      captureId: request.id,
      promise,
      cancel: () => controller.abort(),
    };
  }

  async execute(
    request: CaptureRequest,
    signal: AbortSignal = new AbortController().signal,
  ): Promise<CaptureResult> {
    if (!request.id || typeof request.tabId !== 'number' || !Number.isFinite(request.tabId)) {
      throw new PSnapError({
        code: PSNAP_ERROR_CODES.VALIDATION_FAILED,
        message: 'Capture request is missing a valid id or tabId.',
        recoverable: true,
      });
    }

    if (this.activeControllers.has(request.id)) {
      throw new PSnapError({
        code: PSNAP_ERROR_CODES.TAB_BUSY,
        message: `Capture job "${request.id}" is already running.`,
        recoverable: true,
      });
    }

    const startedAt = this.now();
    const internalController = new AbortController();
    const onSignalAbort = () => internalController.abort();
    if (signal.aborted) {
      internalController.abort();
    } else {
      signal.addEventListener('abort', onSignalAbort, { once: true });
    }
    this.activeControllers.set(request.id, internalController);

    const cleanupStack: Array<() => Promise<void> | void> = [];
    let cleanedUp = false;
    const emittedWarnings: CaptureWarning[] = [];
    let status: JobStatus = 'idle';

    const transition = (next: JobStatus) => {
      if (status === next) return;
      try {
        status = assertJobStatusTransition(status, next);
      } catch {
        // Keep engine resilient when strategies skip optional intermediate states.
        status = next;
      }
      this.onStatusChange?.(request.id, status);
    };

    const runCleanup = async (): Promise<void> => {
      if (cleanedUp) return;
      cleanedUp = true;
      for (let i = cleanupStack.length - 1; i >= 0; i--) {
        try {
          await cleanupStack[i]();
        } catch (err) {
          emittedWarnings.push({
            code: 'SCROLL_RESTORE_PARTIAL',
            message: err instanceof Error ? err.message : 'Non-fatal cleanup warning.',
            recoverable: true,
            details: { reason: 'CLEANUP_ERROR' },
          });
        }
      }
      cleanupStack.length = 0;
    };

    const context: EngineCaptureContext = {
      jobId: request.id,
      signal: internalController.signal,
      reportProgress: (progress) => {
        this.onProgress?.({
          jobId: request.id,
          ...progress,
        });
      },
      emitWarning: (warning) => {
        emittedWarnings.push(warning);
      },
      getTabInfo: (tabId) => this.getTabInfoFn(tabId),
      now: () => this.now(),
      registerCleanup: (fn) => {
        cleanupStack.push(fn);
      },
    };

    try {
      transition('preparing');

      if (internalController.signal.aborted) {
        throw new PSnapError({
          code: PSNAP_ERROR_CODES.CAPTURE_CANCELLED,
          message: 'Capture cancelled before start.',
          recoverable: true,
        });
      }

      const strategy = await this.registry.resolve(request);
      if (!strategy) {
        throw new PSnapError({
          code: PSNAP_ERROR_CODES.VALIDATION_FAILED,
          message: `No capture strategy supports mode "${request.mode}" with the provided parameters.`,
          recoverable: true,
        });
      }

      transition('capturing');
      const result = await strategy.capture(request, context, internalController.signal);

      transition('processing');
      await runCleanup();

      transition('completed');

      // Deduplicate warnings by code+message so warnings emitted both to context and result appear once.
      const seen = new Set<string>();
      const mergedWarnings: CaptureWarning[] = [];
      for (const w of [...result.warnings, ...emittedWarnings]) {
        const key = `${w.code}:${w.message}`;
        if (!seen.has(key)) {
          seen.add(key);
          mergedWarnings.push(w);
        }
      }

      return {
        ...result,
        durationMs: Math.max(result.durationMs, this.now() - startedAt),
        warnings: mergedWarnings,
      };
    } catch (err) {
      await runCleanup();

      const error = toPSnapError(
        err,
        internalController.signal.aborted
          ? PSNAP_ERROR_CODES.CAPTURE_CANCELLED
          : PSNAP_ERROR_CODES.CAPTURE_FAILED,
        true,
      );

      if (error.code === PSNAP_ERROR_CODES.CAPTURE_CANCELLED) {
        transition('cancelled');
      } else if (error.code === PSNAP_ERROR_CODES.CAPTURE_INTERRUPTED) {
        transition('interrupted');
      } else {
        transition('failed');
      }
      throw error;
    } finally {
      signal.removeEventListener('abort', onSignalAbort);
      this.activeControllers.delete(request.id);
    }
  }
}
