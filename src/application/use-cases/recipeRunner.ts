import type { CaptureMode, CaptureResult } from '@/domain/capture';
import {
  captureRecipeSchema,
  interpolateFilenamePattern,
  type CaptureRecipe,
} from '@/domain/recipes';
import { assertCapturableUrl } from '@/platform/chrome';
import { PSNAP_ERROR_CODES, PSnapError } from '@/shared';

export interface RecipeCleanupHandle {
  restore(): Promise<void> | void;
}

export interface RecipeExecutionHooks {
  getPageUrl(tabId: number): Promise<string | undefined>;
  applyViewport?(tabId: number, presetId: string): Promise<RecipeCleanupHandle>;
  applyPageAdjustments?(
    tabId: number,
    adjustments: CaptureRecipe['pageAdjustments'],
  ): Promise<RecipeCleanupHandle>;
  detachDebugger?(tabId: number): Promise<void>;
  executeCapture(params: {
    tabId: number;
    mode: CaptureMode;
    viewportPresetId?: string;
    delayMs: number;
    scaleFactor: number;
    signal?: AbortSignal;
  }): Promise<CaptureResult>;
  compose?(params: {
    result: CaptureResult;
    templateId?: string;
    brandKitId?: string;
    canvasPresetId?: string;
  }): Promise<{ projectId?: string }>;
  exportResult?(params: {
    result: CaptureResult;
    projectId?: string;
    format: CaptureRecipe['export']['format'];
    quality?: number;
    filename: string;
  }): Promise<void>;
}

export interface RecipeRunResult {
  recipeId: string;
  captureResult: CaptureResult;
  projectId?: string;
  filename: string;
  cleanupErrors: string[];
}

export function validateCaptureRecipe(rawRecipe: unknown): CaptureRecipe {
  const parsed = captureRecipeSchema.safeParse(rawRecipe);
  if (!parsed.success) {
    throw new PSnapError({
      code: PSNAP_ERROR_CODES.RECIPE_INVALID,
      message: `Capture recipe is invalid: ${parsed.error.issues.map((i) => i.message).join('; ')}`,
      recoverable: false,
    });
  }
  return parsed.data;
}

/**
 * Executes a declarative CaptureRecipe with guaranteed LIFO cleanup even when a step fails.
 */
export async function runCaptureRecipe(params: {
  recipe: unknown;
  tabId: number;
  userInitiated: boolean;
  hooks: RecipeExecutionHooks;
  signal?: AbortSignal;
}): Promise<RecipeRunResult> {
  if (!params.userInitiated) {
    throw new PSnapError({
      code: PSNAP_ERROR_CODES.VALIDATION_FAILED,
      message: 'Capture recipes can only run from an explicit user action.',
      recoverable: false,
    });
  }

  const recipe = validateCaptureRecipe(params.recipe);
  const cleanupStack: Array<() => Promise<void> | void> = [];
  const cleanupErrors: string[] = [];

  // Always attempt debugger detach on exit when a custom viewport preset was requested.
  if (recipe.capture.viewportPresetId && params.hooks.detachDebugger) {
    const detach = params.hooks.detachDebugger;
    cleanupStack.push(() => detach(params.tabId));
  }

  const runCleanup = async (): Promise<void> => {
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

  try {
    if (params.signal?.aborted) {
      throw new PSnapError({
        code: PSNAP_ERROR_CODES.CAPTURE_CANCELLED,
        message: 'Recipe cancelled before starting.',
        recoverable: true,
      });
    }

    const pageUrl = await params.hooks.getPageUrl(params.tabId);
    assertCapturableUrl(pageUrl);

    if (recipe.capture.viewportPresetId && params.hooks.applyViewport) {
      const vpHandle = await params.hooks.applyViewport(
        params.tabId,
        recipe.capture.viewportPresetId,
      );
      cleanupStack.push(() => vpHandle.restore());
    }

    if (
      params.hooks.applyPageAdjustments &&
      (recipe.pageAdjustments.hiddenSelectors.length > 0 || recipe.pageAdjustments.freezeAnimations)
    ) {
      const adjHandle = await params.hooks.applyPageAdjustments(
        params.tabId,
        recipe.pageAdjustments,
      );
      cleanupStack.push(() => adjHandle.restore());
    }

    if (params.signal?.aborted) {
      throw new PSnapError({
        code: PSNAP_ERROR_CODES.CAPTURE_CANCELLED,
        message: 'Recipe cancelled before capture.',
        recoverable: true,
      });
    }

    const captureResult = await params.hooks.executeCapture({
      tabId: params.tabId,
      mode: recipe.capture.mode,
      viewportPresetId: recipe.capture.viewportPresetId,
      delayMs: recipe.capture.delayMs,
      scaleFactor: recipe.capture.scaleFactor,
      signal: params.signal,
    });

    const composed = params.hooks.compose
      ? await params.hooks.compose({
          result: captureResult,
          templateId: recipe.composition.templateId,
          brandKitId: recipe.composition.brandKitId,
          canvasPresetId: recipe.composition.canvasPresetId,
        })
      : undefined;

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

    if (params.hooks.exportResult) {
      await params.hooks.exportResult({
        result: captureResult,
        projectId: composed?.projectId,
        format: recipe.export.format,
        quality: recipe.export.quality,
        filename,
      });
    }

    return {
      recipeId: recipe.id,
      captureResult,
      projectId: composed?.projectId,
      filename,
      cleanupErrors,
    };
  } finally {
    await runCleanup();
  }
}
