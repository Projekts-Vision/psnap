/**
 * Captures the actual rendered visible viewport at exact browser zoom & DPR.
 * Supports countdown delay, cleanCapture hiding/freeze, PDF/non-injectable tab fallback,
 * and exact decoded pixel dimensions for dataUrl/blob frames.
 */

import {
  assertNotAborted,
  decodeRawFrame,
  getNow,
  persistRawFrame,
  withCaptureLifecycle,
} from './captureHelpers';
import type {
  CaptureContext,
  CaptureRequest,
  CaptureResult,
  CaptureStrategy,
  StrategyDependencies,
} from './types';

export class ViewportCaptureStrategy implements CaptureStrategy {
  readonly id = 'viewport';

  constructor(private readonly deps: StrategyDependencies) {}

  async supports(request: CaptureRequest): Promise<boolean> {
    return request.mode === 'viewport';
  }

  async capture(
    request: CaptureRequest,
    context: CaptureContext,
    signal: AbortSignal,
  ): Promise<CaptureResult> {
    return withCaptureLifecycle(
      request,
      this.deps,
      context,
      signal,
      'viewport',
      { hideOverlay: false },
      async (scope) => {
        // Best-effort overlay hide so PDF viewer / non-injectable tabs still capture cleanly.
        try {
          await this.deps.content.hideOverlay(request.tabId);
          scope.registerCleanup(async () => {
            await this.deps.content.restoreOverlay(request.tabId);
          });
        } catch {
          // Content script unavailable (e.g. built-in PDF viewer); no overlay exists to hide.
        }

        context.reportProgress({
          status: 'capturing',
          phase: 'capturing-viewport',
          percent: 25,
          completedTiles: 0,
          totalTiles: 1,
          message: 'Capturing visible viewport',
        });

        assertNotAborted(signal, 'viewport capture');

        const metrics = await this.deps.content.getPageMetrics(request.tabId).catch(() => null);
        const rawFrame = await this.deps.browser.captureVisibleTab(request.tabId, {
          format: 'png',
        });

        assertNotAborted(signal, 'viewport persist');

        // Resolve real raster pixel dimensions when dataUrl/blob frame omits width/height.
        let resolvedFrame = rawFrame;
        if (
          (rawFrame.kind === 'dataUrl' || rawFrame.kind === 'blob') &&
          (rawFrame.width === undefined || rawFrame.height === undefined)
        ) {
          try {
            const decoded = await decodeRawFrame(rawFrame, this.deps);
            resolvedFrame = { ...rawFrame, width: decoded.width, height: decoded.height };
            if (decoded.kind === 'bitmap' && typeof decoded.bitmap.close === 'function') {
              decoded.bitmap.close();
            }
          } catch {
            // Fall back to viewport * DPR estimate if decoding is unavailable.
          }
        }

        const dpr = metrics?.devicePixelRatio ?? scope.tabInfo.devicePixelRatio ?? 1;
        const cssWidth = Math.max(
          1,
          Math.round(
            metrics?.viewportWidth ??
              scope.tabInfo.viewport?.width ??
              (resolvedFrame.width ?? 1) / dpr,
          ),
        );
        const cssHeight = Math.max(
          1,
          Math.round(
            metrics?.viewportHeight ??
              scope.tabInfo.viewport?.height ??
              (resolvedFrame.height ?? 1) / dpr,
          ),
        );

        context.reportProgress({
          status: 'persisting',
          phase: 'persisting',
          percent: 85,
          completedTiles: 1,
          totalTiles: 1,
          message: 'Saving captured viewport',
        });

        const persisted = await persistRawFrame(
          request.id,
          resolvedFrame,
          Math.round(cssWidth * dpr),
          Math.round(cssHeight * dpr),
          this.deps,
          'viewport',
        );

        return {
          captureId: request.id,
          assetIds: [persisted.assetId],
          sourceUrl: metrics?.url ?? scope.tabInfo.url,
          sourceTitle: metrics?.title ?? scope.tabInfo.title,
          cssDimensions: { width: cssWidth, height: cssHeight },
          pixelDimensions: { width: persisted.width, height: persisted.height },
          devicePixelRatio: dpr,
          strategy: this.id,
          createdAt: getNow(this.deps, context),
          durationMs: Math.max(0, getNow(this.deps, context) - scope.startedAt),
          warnings: scope.warnings,
          tilesCount: 1,
        };
      },
    );
  }
}
