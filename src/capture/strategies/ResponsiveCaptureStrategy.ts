/**
 * Multi-viewport Responsive batch orchestration strategy.
 * Reuses a single CDP emulation session across viewports where feasible,
 * segments tall 2x full-page shots using `maxCanvasSide`, emits honest
 * reload/state-change warnings, falls back cleanly when CDP opt-in is OFF,
 * and always restores viewport & detaches debugger.
 */

import { PSNAP_ERROR_CODES, PSnapError } from '@/shared';
import { DEFAULT_MAX_CANVAS_SIDE } from '../stitching/StitchPlanner';
import {
  assertNotAborted,
  base64ToBlob,
  captureCdpFullPageSlices,
  getNow,
  makeWarning,
  persistRawFrame,
  withCaptureLifecycle,
  withCdpSession,
} from './captureHelpers';
import type {
  CaptureContext,
  CaptureRequest,
  CaptureResult,
  CaptureStrategy,
  ResponsiveTarget,
  StrategyDependencies,
} from './types';

const DEFAULT_RESPONSIVE_TARGETS: readonly ResponsiveTarget[] = [
  { id: 'desktop-1440', label: 'Desktop 1440x900', width: 1440, height: 900, deviceScaleFactor: 2 },
  {
    id: 'tablet-768',
    label: 'Tablet 768x1024',
    width: 768,
    height: 1024,
    deviceScaleFactor: 2,
    mobile: true,
  },
  {
    id: 'mobile-390',
    label: 'Mobile 390x844',
    width: 390,
    height: 844,
    deviceScaleFactor: 2,
    mobile: true,
  },
];

export class ResponsiveCaptureStrategy implements CaptureStrategy {
  readonly id = 'responsive';

  constructor(private readonly deps: StrategyDependencies) {}

  async supports(request: CaptureRequest): Promise<boolean> {
    return request.mode === 'responsive';
  }

  async capture(
    request: CaptureRequest,
    context: CaptureContext,
    signal: AbortSignal,
  ): Promise<CaptureResult> {
    const targets: readonly ResponsiveTarget[] =
      request.responsiveTargets && request.responsiveTargets.length > 0
        ? request.responsiveTargets
        : request.viewport
          ? [
              {
                id: 'custom-viewport',
                label: `${request.viewport.width}x${request.viewport.height}`,
                width: request.viewport.width,
                height: request.viewport.height,
                deviceScaleFactor: request.deviceScaleFactor,
                mobile: request.mobile,
              },
            ]
          : DEFAULT_RESPONSIVE_TARGETS;

    return withCaptureLifecycle(
      request,
      this.deps,
      context,
      signal,
      'responsive',
      { hideOverlay: true },
      async (scope) => {
        scope.pushWarning(
          makeWarning(
            'DYNAMIC_CONTENT',
            'Resizing viewports may trigger responsive layout shifts, media queries, or state changes inside the active tab. Original viewport is restored when finished.',
            { reason: 'RESPONSIVE_STATE_CHANGE_WARNING' },
          ),
        );

        const fullPage = Boolean(request.fullPage);
        const maxSide =
          request.maxTileDimension ?? this.deps.maxCanvasSide ?? DEFAULT_MAX_CANVAS_SIDE;
        const allAssetIds: string[] = [];
        let firstCss = { width: 1, height: 1 };
        let firstPixel = { width: 1, height: 1 };
        let firstDpr = 1;

        try {
          await withCdpSession(
            request,
            this.deps,
            context,
            scope,
            'Responsive multi-viewport capture requires the optional debugger opt-in. P-Snap does not fake responsive layouts by upscaling.',
            async (cdp) => {
              for (let i = 0; i < targets.length; i++) {
                const vp = targets[i];
                assertNotAborted(signal, `responsive viewport ${i + 1}/${targets.length}`);

                const cssW = Math.max(1, Math.round(vp.width));
                const cssH = Math.max(1, Math.round(vp.height));
                const dpr =
                  vp.deviceScaleFactor && vp.deviceScaleFactor > 0
                    ? vp.deviceScaleFactor
                    : request.deviceScaleFactor && request.deviceScaleFactor > 0
                      ? request.deviceScaleFactor
                      : 1;

                const vpLabel = vp.label ?? vp.name ?? vp.id ?? `${cssW}x${cssH}`;

                context.reportProgress({
                  status: 'capturing',
                  phase: 'capturing-responsive',
                  percent: Math.round((i / targets.length) * 90),
                  completedTiles: i,
                  totalTiles: targets.length,
                  message: `Rendering ${vpLabel} (${i + 1}/${targets.length})`,
                });

                try {
                  await cdp.setDeviceMetrics({
                    width: cssW,
                    height: cssH,
                    deviceScaleFactor: dpr,
                    mobile: vp.mobile,
                    touchEnabled: vp.mobile,
                  });
                  await this.deps.content.waitForPageSettle(request.tabId, {
                    waitFonts: true,
                    triggerLazyImages: fullPage,
                    timeoutMs: 2_500,
                  });

                  let targetCssW = cssW;
                  let targetCssH = cssH;
                  if (fullPage) {
                    const layout = await cdp.getLayoutMetrics();
                    targetCssW = Math.max(cssW, Math.round(layout.contentSize.width));
                    targetCssH = Math.max(cssH, Math.round(layout.contentSize.height));
                    allAssetIds.push(
                      ...(await captureCdpFullPageSlices(
                        request,
                        cdp,
                        targetCssW,
                        targetCssH,
                        dpr,
                        maxSide,
                        vpLabel,
                        this.deps,
                        signal,
                        scope,
                      )),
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
                      label: vpLabel,
                      chunkIndex: i,
                      totalChunks: targets.length,
                    });
                    allAssetIds.push(assetId);
                  }

                  if (firstPixel.width === 1 && firstPixel.height === 1 && allAssetIds.length > 0) {
                    firstCss = { width: targetCssW, height: targetCssH };
                    firstPixel = {
                      width: Math.round(targetCssW * dpr),
                      height: Math.round(targetCssH * dpr),
                    };
                    firstDpr = dpr;
                  }
                } catch (err) {
                  if (
                    err instanceof PSnapError &&
                    err.code === PSNAP_ERROR_CODES.CAPTURE_CANCELLED
                  ) {
                    throw err;
                  }
                  const msg = err instanceof Error ? err.message : String(err);
                  scope.pushWarning(
                    makeWarning('FALLBACK_USED', `Viewport ${vpLabel} failed: ${msg}`, {
                      reason: 'RESPONSIVE_VARIANT_FAILED',
                      targetId: vp.id,
                    }),
                  );
                }
              }
            },
          );
        } catch (err) {
          // Graceful non-debugger fallback: capture current visible viewport with explicit warning.
          if (err instanceof PSnapError && err.code === PSNAP_ERROR_CODES.PERMISSION_DENIED) {
            const metrics = await this.deps.content.getPageMetrics(request.tabId).catch(() => null);
            const rawFrame = await this.deps.browser.captureVisibleTab(request.tabId, {
              format: 'png',
            });
            const dpr = metrics?.devicePixelRatio ?? scope.tabInfo.devicePixelRatio ?? 1;
            const cssW = Math.max(
              1,
              Math.round(metrics?.viewportWidth ?? scope.tabInfo.viewport?.width ?? 1),
            );
            const cssH = Math.max(
              1,
              Math.round(metrics?.viewportHeight ?? scope.tabInfo.viewport?.height ?? 1),
            );
            const persisted = await persistRawFrame(
              request.id,
              rawFrame,
              Math.round(cssW * dpr),
              Math.round(cssH * dpr),
              this.deps,
              'viewport-fallback',
            );
            scope.pushWarning(
              makeWarning(
                'FALLBACK_USED',
                'CDP Viewport Emulation is disabled or unavailable; captured the current visible viewport instead. Enable CDP Viewport Emulation in Options for true multi-viewport responsive rendering.',
                { reason: 'CDP_FALLBACK_VISIBLE_VIEWPORT' },
              ),
            );
            allAssetIds.push(persisted.assetId);
            firstCss = { width: cssW, height: cssH };
            firstPixel = { width: persisted.width, height: persisted.height };
            firstDpr = dpr;
          } else {
            throw err;
          }
        }

        if (allAssetIds.length === 0) {
          throw new PSnapError({
            code: PSNAP_ERROR_CODES.CAPTURE_FAILED,
            message: 'All responsive viewport captures failed.',
            recoverable: true,
          });
        }

        return {
          captureId: request.id,
          assetIds: allAssetIds,
          sourceUrl: scope.tabInfo.url,
          sourceTitle: scope.tabInfo.title,
          cssDimensions: firstCss,
          pixelDimensions: firstPixel,
          devicePixelRatio: firstDpr,
          strategy: this.id,
          createdAt: getNow(this.deps, context),
          durationMs: Math.max(0, getNow(this.deps, context) - scope.startedAt),
          warnings: scope.warnings,
          tilesCount: allAssetIds.length,
        };
      },
    );
  }
}
