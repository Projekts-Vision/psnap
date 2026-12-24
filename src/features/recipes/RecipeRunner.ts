import type { CaptureMode, CaptureResult } from '@/domain/capture';
import { interpolateFilenamePattern, type CaptureRecipe } from '@/domain/recipes';
import { assertCapturableUrl } from '@/platform/chrome';
import { PSNAP_ERROR_CODES, PSnapError } from '@/shared';
import { validateCaptureRecipe } from './RecipeValidator';

export type RecipePipelineStageId =
  | 'validate-page'
  | 'apply-viewport'
  | 'apply-adjustments'
  | 'capture'
  | 'apply-template'
  | 'apply-brand-kit'
  | 'export'
  | 'persist-library'
  | 'cleanup';

export interface RecipeStageMeta {
  readonly id: Exclude<RecipePipelineStageId, 'cleanup'>;
  readonly label: string;
}

export const RECIPE_PIPELINE_STAGES: readonly RecipeStageMeta[] = [
  { id: 'validate-page', label: 'Validate page' },
  { id: 'apply-viewport', label: 'Apply viewport' },
  { id: 'apply-adjustments', label: 'Clean page' },
  { id: 'capture', label: 'Capture' },
  { id: 'apply-template', label: 'Compose template' },
  { id: 'apply-brand-kit', label: 'Apply Brand Kit' },
  { id: 'export', label: 'Export' },
  { id: 'persist-library', label: 'Save to Library' },
];

export interface RecipeCleanupHandle {
  restore(): Promise<void> | void;
}

export interface RecipeRunProgress {
  readonly stage: RecipePipelineStageId;
  readonly stageIndex: number;
  readonly totalStages: number;
  readonly percent: number;
  readonly status: 'running' | 'completed' | 'skipped' | 'failed';
  readonly message: string;
}

export interface RecipeRunnerHooks {
  getPageUrl(tabId: number): Promise<string | undefined>;
  applyViewport?(
    tabId: number,
    presetId: string,
    signal: AbortSignal,
  ): Promise<RecipeCleanupHandle>;
  applyPageAdjustments?(
    tabId: number,
    adjustments: CaptureRecipe['pageAdjustments'],
    signal: AbortSignal,
  ): Promise<RecipeCleanupHandle>;
  detachDebugger?(tabId: number): Promise<void>;
  executeCapture(params: {
    tabId: number;
    mode: CaptureMode;
    viewportPresetId?: string;
    delayMs: number;
    scaleFactor: number;
    cleanCapture: CaptureRecipe['pageAdjustments'];
    signal: AbortSignal;
  }): Promise<CaptureResult>;
  applyCompositionTemplate?(params: {
    result: CaptureResult;
    templateId?: string;
    canvasPresetId?: string;
    signal: AbortSignal;
  }): Promise<{ projectId?: string }>;
  applyBrandKit?(params: {
    result: CaptureResult;
    projectId?: string;
    brandKitId: string;
    signal: AbortSignal;
  }): Promise<{ projectId?: string }>;
  exportResult?(params: {
    result: CaptureResult;
    projectId?: string;
    format: CaptureRecipe['export']['format'];
    quality?: number;
    filename: string;
    signal: AbortSignal;
  }): Promise<void>;
  persistToLibrary?(params: {
    recipe: CaptureRecipe;
    result: CaptureResult;
    projectId?: string;
    filename: string;
    signal: AbortSignal;
  }): Promise<{ libraryItemId?: string }>;
}

export interface RecipeRunOptions {
  readonly recipe: unknown;
  readonly tabId: number;
  readonly userInitiated: boolean;
  readonly hooks: RecipeRunnerHooks;
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
  readonly onProgress?: (progress: RecipeRunProgress) => void;
}

export interface RecipeRunOutcome {
  readonly recipeId: string;
  readonly captureResult: CaptureResult;
  readonly projectId?: string;
  readonly libraryItemId?: string;
  readonly filename: string;
  readonly warnings: string[];
  readonly cleanupErrors: string[];
  readonly durationMs: number;
}

const DEFAULT_TIMEOUT_MS = 120_000;

function createLinkedSignal(
  externalSignal: AbortSignal | undefined,
  timeoutMs: number,
): { signal: AbortSignal; didTimeout: () => boolean; dispose: () => void } {
  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = (): void => {
    controller.abort(externalSignal?.reason);
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timer =
    timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          controller.abort(new Error(`Recipe timed out after ${timeoutMs}ms.`));
        }, timeoutMs)
      : null;

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    dispose: () => {
      if (timer !== null) clearTimeout(timer);
      externalSignal?.removeEventListener('abort', onExternalAbort);
    },
  };
}

function throwIfAborted(signal: AbortSignal, didTimeout: () => boolean, stageLabel: string): void {
  if (!signal.aborted) return;
  if (didTimeout()) {
    throw new PSnapError({
      code: PSNAP_ERROR_CODES.CAPTURE_TIMEOUT,
      message: `Recipe timed out during "${stageLabel}".`,
      recoverable: true,
    });
  }
  throw new PSnapError({
    code: PSNAP_ERROR_CODES.CAPTURE_CANCELLED,
    message: `Recipe cancelled during "${stageLabel}".`,
    recoverable: true,
  });
}

function raceWithSignal<T>(
  promise: Promise<T>,
  signal: AbortSignal,
  didTimeout: () => boolean,
  stageLabel: string,
): Promise<T> {
  if (signal.aborted) {
    throwIfAborted(signal, didTimeout, stageLabel);
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => {
      if (didTimeout()) {
        reject(
          new PSnapError({
            code: PSNAP_ERROR_CODES.CAPTURE_TIMEOUT,
            message: `Recipe timed out during "${stageLabel}".`,
            recoverable: true,
          }),
        );
      } else {
        reject(
          new PSnapError({
            code: PSNAP_ERROR_CODES.CAPTURE_CANCELLED,
            message: `Recipe cancelled during "${stageLabel}".`,
            recoverable: true,
          }),
        );
      }
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
}

/**
 * Executes a validated declarative CaptureRecipe pipeline with guaranteed
 * LIFO restoration of viewport, temporary cleanCapture styles/hidden elements,
 * and debugger detachment even on failure, timeout, or AbortSignal cancel.
 */
export async function executeCaptureRecipe(options: RecipeRunOptions): Promise<RecipeRunOutcome> {
  const start = typeof performance !== 'undefined' ? performance.now() : Date.now();
  if (!options.userInitiated) {
    throw new PSnapError({
      code: PSNAP_ERROR_CODES.VALIDATION_FAILED,
      message: 'Capture recipes can only run from an explicit user action.',
      recoverable: false,
    });
  }

  const validation = validateCaptureRecipe(options.recipe);
  if (!validation.ok) {
    throw new PSnapError({
      code: PSNAP_ERROR_CODES.RECIPE_INVALID,
      message: `Capture recipe is invalid: ${validation.errors.join('; ')}`,
      recoverable: false,
    });
  }

  const { recipe } = validation;
  const warnings = [...validation.warnings];
  const cleanupStack: Array<() => Promise<void> | void> = [];
  const cleanupErrors: string[] = [];
  const totalStages = RECIPE_PIPELINE_STAGES.length;
  const { hooks, tabId, onProgress } = options;

  const report = (
    stageIndex: number,
    status: RecipeRunProgress['status'],
    message: string,
  ): void => {
    const meta = RECIPE_PIPELINE_STAGES[stageIndex];
    if (!meta) return;
    const completedWeight = status === 'completed' || status === 'skipped' ? 1 : 0.4;
    const percent = Math.min(100, Math.round(((stageIndex + completedWeight) / totalStages) * 100));
    onProgress?.({
      stage: meta.id,
      stageIndex,
      totalStages,
      percent,
      status,
      message,
    });
  };

  // Always schedule debugger detachment on exit when viewport emulation may attach.
  let debuggerDetachScheduled = false;
  const scheduleDebuggerDetach = (): void => {
    if (debuggerDetachScheduled || !hooks.detachDebugger) return;
    debuggerDetachScheduled = true;
    const detach = hooks.detachDebugger;
    // Unshift so LIFO runs style/viewport restore first, then detaches debugger.
    cleanupStack.unshift(() => detach(tabId));
  };

  if (recipe.capture.viewportPresetId) {
    scheduleDebuggerDetach();
  }

  const runCleanup = async (): Promise<void> => {
    if (cleanupStack.length === 0) return;
    onProgress?.({
      stage: 'cleanup',
      stageIndex: totalStages,
      totalStages,
      percent: 100,
      status: 'running',
      message: 'Restoring page state…',
    });
    while (cleanupStack.length > 0) {
      const task = cleanupStack.pop();
      if (!task) continue;
      try {
        await task();
      } catch (err) {
        cleanupErrors.push(err instanceof Error ? err.message : 'Cleanup step failed.');
      }
    }
  };

  const linked = createLinkedSignal(options.signal, options.timeoutMs ?? DEFAULT_TIMEOUT_MS);

  try {
    // 1. Validate page
    throwIfAborted(linked.signal, linked.didTimeout, 'Validate page');
    report(0, 'running', 'Checking target page eligibility…');
    const pageUrl = await raceWithSignal(
      hooks.getPageUrl(tabId),
      linked.signal,
      linked.didTimeout,
      'Validate page',
    );
    assertCapturableUrl(pageUrl);
    report(0, 'completed', 'Target page validated.');

    // 2. Apply viewport
    if (recipe.capture.viewportPresetId && hooks.applyViewport) {
      throwIfAborted(linked.signal, linked.didTimeout, 'Apply viewport');
      scheduleDebuggerDetach();
      report(1, 'running', `Applying viewport ${recipe.capture.viewportPresetId}…`);
      const vpHandle = await raceWithSignal(
        hooks.applyViewport(tabId, recipe.capture.viewportPresetId, linked.signal),
        linked.signal,
        linked.didTimeout,
        'Apply viewport',
      );
      cleanupStack.push(() => vpHandle.restore());
      report(1, 'completed', 'Viewport applied.');
    } else {
      report(1, 'skipped', 'Using active tab viewport.');
    }

    // 3. Apply cleanCapture temporary adjustments (hiddenSelectors + freezeAnimations)
    const hasAdjustments =
      recipe.pageAdjustments.hiddenSelectors.length > 0 || recipe.pageAdjustments.freezeAnimations;
    if (hasAdjustments && hooks.applyPageAdjustments) {
      throwIfAborted(linked.signal, linked.didTimeout, 'Clean page');
      report(2, 'running', 'Applying temporary page adjustments…');
      const adjHandle = await raceWithSignal(
        hooks.applyPageAdjustments(tabId, recipe.pageAdjustments, linked.signal),
        linked.signal,
        linked.didTimeout,
        'Clean page',
      );
      cleanupStack.push(() => adjHandle.restore());
      report(2, 'completed', 'Temporary page adjustments applied.');
    } else {
      report(2, 'skipped', 'No page adjustments configured.');
    }

    // 4. Capture
    throwIfAborted(linked.signal, linked.didTimeout, 'Capture');
    report(3, 'running', `Capturing (${recipe.capture.mode})…`);
    const captureResult = await raceWithSignal(
      hooks.executeCapture({
        tabId,
        mode: recipe.capture.mode,
        viewportPresetId: recipe.capture.viewportPresetId,
        delayMs: recipe.capture.delayMs,
        scaleFactor: recipe.capture.scaleFactor,
        cleanCapture: recipe.pageAdjustments,
        signal: linked.signal,
      }),
      linked.signal,
      linked.didTimeout,
      'Capture',
    );
    for (const warning of captureResult.warnings) {
      warnings.push(warning.message);
    }
    report(3, 'completed', 'Capture complete.');

    // 5. Apply composition template
    let projectId: string | undefined;
    if (
      hooks.applyCompositionTemplate &&
      (recipe.composition.templateId || recipe.composition.canvasPresetId)
    ) {
      throwIfAborted(linked.signal, linked.didTimeout, 'Compose template');
      report(4, 'running', 'Applying composition template…');
      const composed = await raceWithSignal(
        hooks.applyCompositionTemplate({
          result: captureResult,
          templateId: recipe.composition.templateId,
          canvasPresetId: recipe.composition.canvasPresetId,
          signal: linked.signal,
        }),
        linked.signal,
        linked.didTimeout,
        'Compose template',
      );
      projectId = composed.projectId;
      report(4, 'completed', 'Composition template applied.');
    } else {
      report(4, 'skipped', 'No composition template configured.');
    }

    // 6. Apply Brand Kit
    if (hooks.applyBrandKit && recipe.composition.brandKitId) {
      throwIfAborted(linked.signal, linked.didTimeout, 'Apply Brand Kit');
      report(5, 'running', 'Applying Brand Kit…');
      const branded = await raceWithSignal(
        hooks.applyBrandKit({
          result: captureResult,
          projectId,
          brandKitId: recipe.composition.brandKitId,
          signal: linked.signal,
        }),
        linked.signal,
        linked.didTimeout,
        'Apply Brand Kit',
      );
      projectId = branded.projectId ?? projectId;
      report(5, 'completed', 'Brand Kit applied.');
    } else {
      report(5, 'skipped', 'No Brand Kit configured.');
    }

    // 7. Export
    const ext = recipe.export.format === 'jpeg' ? 'jpg' : recipe.export.format;
    const filename = interpolateFilenamePattern(
      recipe.export.filenamePattern,
      {
        url: captureResult.sourceUrl ?? pageUrl,
        width: captureResult.pixelDimensions.width,
        height: captureResult.pixelDimensions.height,
        mode: recipe.capture.mode,
        preset: recipe.capture.viewportPresetId ?? recipe.composition.canvasPresetId ?? 'custom',
        title: captureResult.sourceTitle ?? recipe.name,
      },
      ext,
    );

    if (hooks.exportResult) {
      throwIfAborted(linked.signal, linked.didTimeout, 'Export');
      report(6, 'running', `Exporting ${filename}…`);
      await raceWithSignal(
        hooks.exportResult({
          result: captureResult,
          projectId,
          format: recipe.export.format,
          quality: recipe.export.quality,
          filename,
          signal: linked.signal,
        }),
        linked.signal,
        linked.didTimeout,
        'Export',
      );
      report(6, 'completed', `Exported ${filename}.`);
    } else {
      report(6, 'skipped', 'No export destination attached.');
    }

    // 8. Persist to Library
    let libraryItemId: string | undefined;
    if (hooks.persistToLibrary) {
      throwIfAborted(linked.signal, linked.didTimeout, 'Save to Library');
      report(7, 'running', 'Saving to Library…');
      const saved = await raceWithSignal(
        hooks.persistToLibrary({
          recipe,
          result: captureResult,
          projectId,
          filename,
          signal: linked.signal,
        }),
        linked.signal,
        linked.didTimeout,
        'Save to Library',
      );
      libraryItemId = saved.libraryItemId;
      report(7, 'completed', 'Saved to Library.');
    } else {
      report(7, 'skipped', 'Library persistence skipped.');
    }

    const end = typeof performance !== 'undefined' ? performance.now() : Date.now();
    return {
      recipeId: recipe.id,
      captureResult,
      projectId,
      libraryItemId,
      filename,
      warnings,
      cleanupErrors,
      durationMs: Math.max(0, Math.round(end - start)),
    };
  } finally {
    linked.dispose();
    await runCleanup();
  }
}

export class RecipeRunner {
  constructor(private readonly hooks: RecipeRunnerHooks) {}

  run(params: Omit<RecipeRunOptions, 'hooks'>): Promise<RecipeRunOutcome> {
    return executeCaptureRecipe({
      ...params,
      hooks: this.hooks,
    });
  }
}
