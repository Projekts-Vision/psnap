/**
 * Custom CSS viewport rendering via CDP Emulation (`CdpEmulationSession`).
 * Explicitly reports CSS dimensions, DPR, and actual raster pixel dimensions separately
 * (e.g. 1440x900 @ DPR 2 -> 2880x1800px).
 * NEVER fakes raster upscaling as responsive rendering.
 */

import { PSNAP_ERROR_CODES, PSnapError } from '@/shared';
import { DEFAULT_MAX_CANVAS_SIDE } from '../stitching/StitchPlanner';
import {
  assertNotAborted,
  base64ToBlob,
  captureCdpFullPageSlices,
  getNow,
  withCaptureLifecycle,
  withCdpSession,
} from './captureHelpers';
import type {
  CaptureContext,
  CaptureRequest,
  CaptureResult,
  CaptureStrategy,
  StrategyDependencies,
} from './types';

export class CustomViewportStrategy implements CaptureStrategy {
  readonly id = 'custom-viewport';

  constructor(private readonly deps: StrategyDependencies) {}

  async supports(request: CaptureRequest): Promise<boolean> {
    return (
      request.mode === 'custom-viewport' &&
      request.viewport !== undefined &&
      request.viewport.width > 0 &&
      request.viewport.height > 0
    );
  }

  async capture(
    request: CaptureRequest,
    context: CaptureContext,
    signal: AbortSignal,
  ): Promise<CaptureResult> {
    if (!request.viewport || request.viewport.width <= 0 || request.viewport.height <= 0) {
      throw new PSnapError({
        code: PSNAP_ERROR_CODES.VALIDATION_FAILED,
        message: 'Custom viewport capture requires positive viewport width and height.',
        recoverable: true,
      });
    }

    const cssWidth = Math.round(request.viewport.width);
    const cssHeight = Math.round(request.viewport.height);
    const dpr =
      request.deviceScaleFactor && request.deviceScaleFactor > 0 ? request.deviceScaleFactor : 1;
    const fullPage = Boolean(request.fullPage);
    const maxSide = request.maxTileDimension ?? this.deps.maxCanvasSide ?? DEFAULT_MAX_CANVAS_SIDE;

    return withCaptureLifecycle(
      request,
      this.deps,
      context,
      signal,
      'custom-viewport',
      { hideOverlay: true },
      async (scope) =>
        withCdpSession(
          request,
          this.deps,
          context,
          scope,
          'Exact CSS viewport emulation requires the optional debugger permission. P-Snap will not fake responsive rendering by upscaling.',
          async (cdp) => {
            assertNotAborted(signal, 'custom-viewport emulate');

            await cdp.setDeviceMetrics({
              width: cssWidth,
              height: cssHeight,
              deviceScaleFactor: dpr,
              mobile: request.mobile,
              touchEnabled: request.mobile,
            });
            await this.deps.content.waitForPageSettle(request.tabId, {
              waitFonts: true,
              triggerLazyImages: fullPage,
              timeoutMs: 3_000,
            });
            assertNotAborted(signal, 'custom-viewport capture');

            let targetCssW = cssWidth;
            let targetCssH = cssHeight;
            let assetIds: string[];

            if (fullPage) {
              const layout = await cdp.getLayoutMetrics();
              targetCssW = Math.max(cssWidth, Math.round(layout.contentSize.width));
              targetCssH = Math.max(cssHeight, Math.round(layout.contentSize.height));
              assetIds = await captureCdpFullPageSlices(
                request,
                cdp,
                targetCssW,
                targetCssH,
                dpr,
                maxSide,
                `viewport-${cssWidth}x${cssHeight}`,
                this.deps,
                signal,
                scope,
              );
            } else {
              const shot = await cdp.captureScreenshot({
                format: 'png',
                captureBeyondViewport: false,
                fromSurface: true,
              });
              const { assetId } = await this.deps.browser.persistAsset({
                captureId: request.id,
                mimeType: 'image/png',
                width: Math.round(targetCssW * dpr),
                height: Math.round(targetCssH * dpr),
                blob: base64ToBlob(shot.data, 'image/png'),
                label: `viewport-${cssWidth}x${cssHeight}@${dpr}x`,
              });
              assetIds = [assetId];
            }

            return {
              captureId: request.id,
              assetIds,
              sourceUrl: scope.tabInfo.url,
              sourceTitle: scope.tabInfo.title,
              cssDimensions: { width: targetCssW, height: targetCssH },
              pixelDimensions: {
                width: Math.round(targetCssW * dpr),
                height: Math.round(targetCssH * dpr),
              },
              devicePixelRatio: dpr,
              strategy: this.id,
              createdAt: getNow(this.deps, context),
              durationMs: Math.max(0, getNow(this.deps, context) - scope.startedAt),
              warnings: scope.warnings,
              tilesCount: assetIds.length,
            };
          },
        ),
    );
  }
}
