/**
 * Captures multiple user-selected regions, producing separate asset IDs
 * and regionsCount metadata suitable for Studio multi-layer composition.
 * Reuses a single viewport snapshot for all in-viewport regions.
 */

import { PSNAP_ERROR_CODES, PSnapError } from '@/shared';
import { planViewportCrop } from '../stitching/StitchPlanner';
import { cropFrame } from '../stitching/TileAssembler';
import { RegionCaptureStrategy } from './RegionCaptureStrategy';
import {
  assertNotAborted,
  decodeRawFrame,
  fitsInViewport,
  getNow,
  persistChunks,
  withCaptureLifecycle,
} from './captureHelpers';
import type {
  CaptureContext,
  CaptureRequest,
  CaptureResult,
  CaptureStrategy,
  Rectangle,
  StrategyDependencies,
} from './types';

export class MultiRegionCaptureStrategy implements CaptureStrategy {
  readonly id = 'multi-region';
  private readonly regionStrategy: RegionCaptureStrategy;

  constructor(private readonly deps: StrategyDependencies) {
    this.regionStrategy = new RegionCaptureStrategy(deps);
  }

  async supports(request: CaptureRequest): Promise<boolean> {
    return (
      request.mode === 'multi-region' &&
      Array.isArray(request.regions) &&
      request.regions.length > 0
    );
  }

  async capture(
    request: CaptureRequest,
    context: CaptureContext,
    signal: AbortSignal,
  ): Promise<CaptureResult> {
    const regions = (request.regions ?? []).filter((r) => r.width > 0 && r.height > 0);
    if (regions.length === 0) {
      throw new PSnapError({
        code: PSNAP_ERROR_CODES.VALIDATION_FAILED,
        message: 'Multi-region capture requires at least one region with positive dimensions.',
        recoverable: true,
      });
    }

    return withCaptureLifecycle(
      request,
      this.deps,
      context,
      signal,
      'multi-region',
      { hideOverlay: true },
      async (scope) => {
        const metrics = await this.deps.content.getPageMetrics(request.tabId);
        const dpr = metrics.devicePixelRatio || scope.tabInfo.devicePixelRatio || 1;
        const inViewport = regions.filter((r) =>
          fitsInViewport(r, metrics.viewportWidth, metrics.viewportHeight),
        );
        const outOfViewport = regions.filter(
          (r) => !fitsInViewport(r, metrics.viewportWidth, metrics.viewportHeight),
        );

        const assetIds: string[] = [];
        const capturedBounds: Rectangle[] = [];

        if (inViewport.length > 0) {
          const rawFrame = await this.deps.browser.captureVisibleTab(request.tabId, {
            format: 'png',
          });
          const decoded = await decodeRawFrame(rawFrame, this.deps);
          try {
            for (let i = 0; i < inViewport.length; i++) {
              assertNotAborted(signal, `multi-region crop ${i + 1}/${inViewport.length}`);
              const region = inViewport[i];
              const crop = planViewportCrop(
                region,
                { width: metrics.viewportWidth, height: metrics.viewportHeight },
                dpr,
                { width: decoded.width, height: decoded.height },
              );
              const chunk = await cropFrame(decoded, crop.sourceRect, {
                outputFormat: decoded.kind === 'rgba' && !this.deps.canvasFactory ? 'rgba' : 'png',
                canvasFactory: this.deps.canvasFactory,
                closeBitmapsAfterDraw: false,
              });
              assetIds.push(
                ...(await persistChunks(request.id, [chunk], this.deps, `region-${i + 1}`)),
              );
              capturedBounds.push(region);

              context.reportProgress({
                status: 'capturing',
                phase: 'cropping-regions',
                percent: Math.round(((i + 1) / regions.length) * 90),
                completedTiles: i + 1,
                totalTiles: regions.length,
                message: `Cropped region ${i + 1} of ${regions.length}`,
              });
            }
          } finally {
            if (decoded.kind === 'bitmap' && typeof decoded.bitmap.close === 'function') {
              decoded.bitmap.close();
            }
          }
        }

        for (let i = 0; i < outOfViewport.length; i++) {
          const region = outOfViewport[i];
          const idx = inViewport.length + i + 1;
          assertNotAborted(signal, `multi-region stitched ${idx}/${regions.length}`);
          const subResult = await this.regionStrategy.capture(
            {
              ...request,
              id: `${request.id}-r${idx}`,
              mode: 'region',
              region,
              delayMs: 0,
              cleanCapture: undefined,
            },
            context,
            signal,
          );
          assetIds.push(...subResult.assetIds);
          scope.warnings.push(...subResult.warnings);
          capturedBounds.push(region);
        }

        const unionW = Math.max(
          1,
          Math.round(
            Math.max(...capturedBounds.map((r) => r.x + r.width)) -
              Math.min(...capturedBounds.map((r) => r.x)),
          ),
        );
        const unionH = Math.max(
          1,
          Math.round(
            Math.max(...capturedBounds.map((r) => r.y + r.height)) -
              Math.min(...capturedBounds.map((r) => r.y)),
          ),
        );

        return {
          captureId: request.id,
          assetIds,
          sourceUrl: metrics.url ?? scope.tabInfo.url,
          sourceTitle: metrics.title ?? scope.tabInfo.title,
          cssDimensions: { width: unionW, height: unionH },
          pixelDimensions: { width: Math.round(unionW * dpr), height: Math.round(unionH * dpr) },
          devicePixelRatio: dpr,
          strategy: this.id,
          createdAt: getNow(this.deps, context),
          durationMs: Math.max(0, getNow(this.deps, context) - scope.startedAt),
          warnings: scope.warnings,
          regionsCount: capturedBounds.length,
          tilesCount: assetIds.length,
        };
      },
    );
  }
}
