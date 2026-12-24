/**
 * Full-page scroll-and-stitch capture strategy:
 * - Waits for `document.fonts.ready` and lazy-image triggering
 * - Handles horizontal overflow (2D tiling) and fractional DPR alignment
 * - Keeps fixed/sticky headers on frame 0 and hides them on subsequent tiles
 * - Enforces rate-limit friendly capture spacing (`>= 550ms` default)
 * - Segments oversized pages (> 16384px or memory budget) into safe chunks
 * - Guarantees scroll & style restoration via cleanup on success, error, or cancel
 */

import { planStitch } from '../stitching/StitchPlanner';
import {
  assertNotAborted,
  captureAndAssembleScrollPlan,
  getNow,
  makeWarning,
  mapPlannerWarnings,
  withCaptureLifecycle,
} from './captureHelpers';
import type {
  CaptureContext,
  CaptureRequest,
  CaptureResult,
  CaptureStrategy,
  StrategyDependencies,
} from './types';

export class FullPageCaptureStrategy implements CaptureStrategy {
  readonly id = 'full-page';

  constructor(private readonly deps: StrategyDependencies) {}

  async supports(request: CaptureRequest): Promise<boolean> {
    return request.mode === 'full-page';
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
      'full-page',
      { hideOverlay: true, saveScrollTree: true },
      async (scope) => {
        context.reportProgress({
          status: 'preparing',
          phase: 'waiting-for-settle',
          percent: 5,
          message: 'Waiting for fonts and lazy images',
        });

        await this.deps.content.waitForPageSettle(request.tabId, {
          waitFonts: true,
          triggerLazyImages: true,
          timeoutMs: 5_000,
        });
        assertNotAborted(signal, 'full-page settle');

        const metrics = await this.deps.content.getPageMetrics(request.tabId);
        const dpr = metrics.devicePixelRatio || scope.tabInfo.devicePixelRatio || 1;

        const plan = planStitch({
          contentSize: { width: metrics.scrollWidth, height: metrics.scrollHeight },
          viewportSize: { width: metrics.viewportWidth, height: metrics.viewportHeight },
          devicePixelRatio: dpr,
          stickyHeaderHeightCssPx: metrics.stickyHeaderHeight ?? 0,
          captureHorizontalOverflow: this.deps.captureHorizontalOverflow ?? true,
          maxCanvasSide: request.maxTileDimension ?? this.deps.maxCanvasSide,
          maxChunkBytes: this.deps.maxChunkBytes,
          maxTiles: this.deps.maxFullPageTiles,
        });

        for (const w of mapPlannerWarnings(plan.warnings)) scope.pushWarning(w);
        if (metrics.hasFixedElements) {
          scope.pushWarning(
            makeWarning(
              'STICKY_HEADER_DETECTED',
              'Fixed/sticky elements were kept on frame 0 and hidden on subsequent tiles to avoid duplicates.',
            ),
          );
        }

        const out = await captureAndAssembleScrollPlan(
          request,
          plan,
          this.deps,
          context,
          signal,
          scope,
          {
            label: 'full-page',
            phase: 'capturing-tiles',
            settlePerTile: true,
            viewportWidth: metrics.viewportWidth,
            viewportHeight: metrics.viewportHeight,
            dpr,
          },
        );

        return {
          captureId: request.id,
          assetIds: out.assetIds,
          sourceUrl: metrics.url ?? scope.tabInfo.url,
          sourceTitle: metrics.title ?? scope.tabInfo.title,
          cssDimensions: {
            width: Math.round(plan.contentCssSize.width),
            height: Math.round(plan.contentCssSize.height),
          },
          pixelDimensions: { width: out.totalWidth, height: out.totalHeight },
          devicePixelRatio: dpr,
          strategy: this.id,
          createdAt: getNow(this.deps, context),
          durationMs: Math.max(0, getNow(this.deps, context) - scope.startedAt),
          warnings: scope.warnings,
          tilesCount: plan.tiles.length,
        };
      },
    );
  }
}
