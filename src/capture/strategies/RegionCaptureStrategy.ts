/**
 * Precision DPR-exact region capture (<= 1 output px alignment, zero overlay pixels).
 * Uses a single native viewport crop when the region fits inside the current viewport,
 * or scrolls and stitches cleanly when the requested region exceeds viewport bounds.
 */

import { PSNAP_ERROR_CODES, PSnapError } from '@/shared';
import { planStitch, planViewportCrop } from '../stitching/StitchPlanner';
import { cropFrame } from '../stitching/TileAssembler';
import {
  assertNotAborted,
  captureAndAssembleScrollPlan,
  decodeRawFrame,
  fitsInViewport,
  getNow,
  makeWarning,
  mapPlannerWarnings,
  persistChunks,
  withCaptureLifecycle,
} from './captureHelpers';
import type {
  CaptureContext,
  CaptureRequest,
  CaptureResult,
  CaptureStrategy,
  StrategyDependencies,
} from './types';

export class RegionCaptureStrategy implements CaptureStrategy {
  readonly id = 'region';

  constructor(private readonly deps: StrategyDependencies) {}

  async supports(request: CaptureRequest): Promise<boolean> {
    return (
      request.mode === 'region' &&
      request.region !== undefined &&
      request.region.width > 0 &&
      request.region.height > 0
    );
  }

  async capture(
    request: CaptureRequest,
    context: CaptureContext,
    signal: AbortSignal,
  ): Promise<CaptureResult> {
    const region = request.region;
    if (!region || region.width <= 0 || region.height <= 0) {
      throw new PSnapError({
        code: PSNAP_ERROR_CODES.VALIDATION_FAILED,
        message: 'Region capture requires a valid rectangle with positive width and height.',
        recoverable: true,
      });
    }

    return withCaptureLifecycle(
      request,
      this.deps,
      context,
      signal,
      'region',
      { hideOverlay: true },
      async (scope) => {
        const metrics = await this.deps.content.getPageMetrics(request.tabId);
        const dpr = metrics.devicePixelRatio || scope.tabInfo.devicePixelRatio || 1;

        if (fitsInViewport(region, metrics.viewportWidth, metrics.viewportHeight)) {
          context.reportProgress({
            status: 'capturing',
            phase: 'capturing-region',
            percent: 30,
            completedTiles: 0,
            totalTiles: 1,
            message: 'Capturing region from viewport',
          });

          const rawFrame = await this.deps.browser.captureVisibleTab(request.tabId, {
            format: 'png',
          });
          assertNotAborted(signal, 'region crop');

          const tileFrame = await decodeRawFrame(rawFrame, this.deps);
          const crop = planViewportCrop(
            region,
            { width: metrics.viewportWidth, height: metrics.viewportHeight },
            dpr,
            { width: tileFrame.width, height: tileFrame.height },
          );

          if (crop.clipped) {
            scope.pushWarning(
              makeWarning(
                'FALLBACK_USED',
                'Selected region extended slightly outside viewport and was clamped.',
                { reason: 'REGION_CLIPPED' },
              ),
            );
          }

          const chunk = await cropFrame(tileFrame, crop.sourceRect, {
            outputFormat: tileFrame.kind === 'rgba' && !this.deps.canvasFactory ? 'rgba' : 'png',
            canvasFactory: this.deps.canvasFactory,
            closeBitmapsAfterDraw: tileFrame.kind === 'bitmap',
          });

          const assetIds = await persistChunks(request.id, [chunk], this.deps, 'region');
          return {
            captureId: request.id,
            assetIds,
            sourceUrl: metrics.url ?? scope.tabInfo.url,
            sourceTitle: metrics.title ?? scope.tabInfo.title,
            cssDimensions: {
              width: Math.max(1, Math.round(crop.outputSize.width / dpr)),
              height: Math.max(1, Math.round(crop.outputSize.height / dpr)),
            },
            pixelDimensions: { width: chunk.width, height: chunk.height },
            devicePixelRatio: dpr,
            strategy: this.id,
            createdAt: getNow(this.deps, context),
            durationMs: Math.max(0, getNow(this.deps, context) - scope.startedAt),
            warnings: scope.warnings,
            regionsCount: 1,
            tilesCount: 1,
          };
        }

        const scrollToken = await this.deps.content.saveScrollTree(request.tabId);
        scope.registerCleanup(async () => {
          await this.deps.content.restoreScrollTree(request.tabId, scrollToken);
        });

        const plan = planStitch({
          contentSize: { width: region.width, height: region.height },
          viewportSize: { width: metrics.viewportWidth, height: metrics.viewportHeight },
          devicePixelRatio: dpr,
          origin: {
            x: Math.max(0, metrics.scrollX + region.x),
            y: Math.max(0, metrics.scrollY + region.y),
          },
          maxCanvasSide: request.maxTileDimension ?? this.deps.maxCanvasSide,
          maxChunkBytes: this.deps.maxChunkBytes,
          maxTiles: this.deps.maxFullPageTiles,
        });
        for (const w of mapPlannerWarnings(plan.warnings)) scope.pushWarning(w);

        const out = await captureAndAssembleScrollPlan(
          request,
          plan,
          this.deps,
          context,
          signal,
          scope,
          {
            label: 'region',
            phase: 'capturing-region-tiles',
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
          cssDimensions: { width: Math.round(region.width), height: Math.round(region.height) },
          pixelDimensions: { width: out.totalWidth, height: out.totalHeight },
          devicePixelRatio: dpr,
          strategy: this.id,
          createdAt: getNow(this.deps, context),
          durationMs: Math.max(0, getNow(this.deps, context) - scope.startedAt),
          warnings: scope.warnings,
          regionsCount: 1,
          tilesCount: plan.tiles.length,
        };
      },
    );
  }
}
