/**
 * Vertical, horizontal, and 2D scrollable container capture strategy:
 * - Supports tables, Kanban boards, CRM pipelines, modals, chats, and nested scroll panes
 * - Suppresses internal sticky headers after row 0
 * - Controlled stepping for virtualized / dynamic lists with explicit infinite-scroll caps & warnings
 * - Full scroll-tree restoration guaranteed on completion, cancel, or error
 */

import { PSNAP_ERROR_CODES, PSnapError } from '@/shared';
import { planStitch, planViewportCrop } from '../stitching/StitchPlanner';
import { cropFrame, type CapturedTile } from '../stitching/TileAssembler';
import {
  assembleAndPersistTiles,
  assertNotAborted,
  createCaptureRateLimiter,
  decodeRawFrame,
  disposeTileBitmaps,
  getNow,
  makeWarning,
  mapPlannerWarnings,
  trimStitchPlanToTiles,
  withCaptureLifecycle,
} from './captureHelpers';
import type {
  CaptureContext,
  CaptureRequest,
  CaptureResult,
  CaptureStrategy,
  StrategyDependencies,
} from './types';

export const DEFAULT_MAX_CONTAINER_STEPS = 80;
export const DEFAULT_MAX_CONTAINER_HEIGHT_CSS_PX = 30_000;
export const DEFAULT_MAX_VIRTUALIZED_STALE_STEPS = 3;

export class ContainerCaptureStrategy implements CaptureStrategy {
  readonly id = 'container';

  constructor(private readonly deps: StrategyDependencies) {}

  async supports(request: CaptureRequest): Promise<boolean> {
    return request.mode === 'container';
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
      'container',
      { hideOverlay: true, saveScrollTree: true },
      async (scope) => {
        const selector = request.container?.selector;
        if (selector) {
          // Ensure off-screen containers are scrolled into the browser viewport before measuring/cropping.
          await this.deps.content.scrollElementIntoView(request.tabId, selector).catch(() => null);
        }
        const container = await this.deps.content.getContainerInfo(request.tabId, selector);
        if (!container) {
          throw new PSnapError({
            code: PSNAP_ERROR_CODES.NOT_FOUND,
            message: selector
              ? `Scrollable container "${selector}" was not found.`
              : 'No scrollable container was found on this page.',
            recoverable: true,
          });
        }

        const metrics = await this.deps.content.getPageMetrics(request.tabId).catch(() => null);
        const dpr =
          container.devicePixelRatio ||
          metrics?.devicePixelRatio ||
          scope.tabInfo.devicePixelRatio ||
          1;
        const maxSteps = Math.max(
          1,
          request.container?.maxScrollSteps ??
            this.deps.maxContainerSteps ??
            DEFAULT_MAX_CONTAINER_STEPS,
        );
        const maxHeightCss = Math.max(
          container.clientHeight,
          this.deps.maxContainerHeightCssPx ?? DEFAULT_MAX_CONTAINER_HEIGHT_CSS_PX,
        );

        let effectiveHeight = container.scrollHeight;
        if (effectiveHeight > maxHeightCss) {
          effectiveHeight = maxHeightCss;
          scope.pushWarning(
            makeWarning(
              'VIRTUALIZED_CONTAINER',
              `Container height (${Math.round(container.scrollHeight)}px) exceeded safety cap (${maxHeightCss}px); captured up to cap.`,
              { reason: 'INFINITE_SCROLL_HEIGHT_CAP', capCssPx: maxHeightCss },
            ),
          );
        }

        const effectiveWidth =
          this.deps.captureHorizontalOverflow === false
            ? Math.min(container.scrollWidth, container.clientWidth)
            : container.scrollWidth;

        if (container.hasNestedScroll) {
          scope.pushWarning(
            makeWarning(
              'DYNAMIC_CONTENT',
              'Container has nested scroll panels; full scroll tree is restored after capture.',
              { reason: 'NESTED_SCROLL_DETECTED' },
            ),
          );
        }
        if (container.isVirtualized) {
          scope.pushWarning(
            makeWarning(
              'VIRTUALIZED_CONTAINER',
              `Virtualized/dynamic list detected; controlled stepping is capped at ${maxSteps} steps and ${maxHeightCss}px.`,
              { maxSteps, maxHeightCss },
            ),
          );
        }

        const stickyHeight =
          (request.container?.includeStickyHeaders ?? true)
            ? (container.stickyHeaderHeight ?? 0)
            : 0;
        const plan = planStitch({
          contentSize: { width: effectiveWidth, height: effectiveHeight },
          viewportSize: {
            width: Math.max(1, container.clientWidth),
            height: Math.max(1, container.clientHeight),
          },
          devicePixelRatio: dpr,
          stickyHeaderHeightCssPx: stickyHeight,
          captureHorizontalOverflow: this.deps.captureHorizontalOverflow ?? true,
          maxCanvasSide: request.maxTileDimension ?? this.deps.maxCanvasSide,
          maxChunkBytes: this.deps.maxChunkBytes,
          maxTiles: maxSteps,
        });
        for (const w of mapPlannerWarnings(plan.warnings)) scope.pushWarning(w);

        const rateLimiter = createCaptureRateLimiter(this.deps);
        const capturedTiles: CapturedTile[] = [];
        const maxStaleSteps = Math.max(
          1,
          this.deps.maxVirtualizedStaleSteps ?? DEFAULT_MAX_VIRTUALIZED_STALE_STEPS,
        );
        let staleCount = 0;
        let lastScrollWidth = container.scrollWidth;
        let lastScrollHeight = container.scrollHeight;
        let fixedHidden = false;
        let loopSucceeded = false;
        let stalledEarly = false;

        const viewportW =
          metrics?.viewportWidth ??
          Math.max(container.viewportRect.x + container.viewportRect.width, container.clientWidth);
        const viewportH =
          metrics?.viewportHeight ??
          Math.max(
            container.viewportRect.y + container.viewportRect.height,
            container.clientHeight,
          );

        try {
          for (const tile of plan.tiles) {
            assertNotAborted(signal, `container tile ${tile.index + 1}/${plan.tiles.length}`);

            if (tile.suppressFixedElements && !fixedHidden && stickyHeight > 0) {
              await this.deps.content.setFixedElementsHidden(
                request.tabId,
                true,
                container.selector,
              );
              fixedHidden = true;
              scope.registerCleanup(async () => {
                await this.deps.content.setFixedElementsHidden(
                  request.tabId,
                  false,
                  container.selector,
                );
              });
            }

            const scrolled = await this.deps.content.scrollContainerTo(
              request.tabId,
              container.selector,
              tile.scrollX,
              tile.scrollY,
            );

            if (container.isVirtualized) {
              const grew =
                scrolled.scrollHeight > lastScrollHeight + 1 ||
                scrolled.scrollWidth > lastScrollWidth + 1;
              lastScrollHeight = scrolled.scrollHeight;
              lastScrollWidth = scrolled.scrollWidth;
              if (!scrolled.changed && !grew) {
                staleCount++;
                if (staleCount >= maxStaleSteps) {
                  scope.pushWarning(
                    makeWarning(
                      'VIRTUALIZED_CONTAINER',
                      `Stopped early after ${staleCount} consecutive steps with no scroll progress.`,
                      { reason: 'VIRTUALIZED_SCROLL_STALLED' },
                    ),
                  );
                  stalledEarly = true;
                  break;
                }
              } else {
                staleCount = 0;
              }
            }

            await rateLimiter.wait(signal);
            const rawFrame = await this.deps.browser.captureVisibleTab(request.tabId, {
              format: 'png',
            });
            const decoded = await decodeRawFrame(rawFrame, this.deps);
            const crop = planViewportCrop(
              container.viewportRect,
              { width: viewportW, height: viewportH },
              dpr,
              { width: decoded.width, height: decoded.height },
            );
            const cropped = await cropFrame(decoded, crop.sourceRect, {
              outputFormat: 'rgba',
              canvasFactory: this.deps.canvasFactory,
              closeBitmapsAfterDraw: decoded.kind === 'bitmap',
            });
            if (cropped.rgba) {
              capturedTiles.push({
                tileIndex: tile.index,
                frame: {
                  kind: 'rgba',
                  buffer: cropped.rgba,
                  width: cropped.width,
                  height: cropped.height,
                },
                actualScrollX: scrolled.x,
                actualScrollY: scrolled.y,
              });
            }

            const done = tile.index + 1;
            context.reportProgress({
              status: 'capturing',
              phase: 'capturing-container',
              percent: Math.round((done / plan.tiles.length) * 75),
              completedTiles: done,
              totalTiles: plan.tiles.length,
              message: `Captured container tile ${done} of ${plan.tiles.length}`,
            });
          }
          loopSucceeded = true;
        } finally {
          if (fixedHidden) {
            await this.deps.content.setFixedElementsHidden(
              request.tabId,
              false,
              container.selector,
            );
          }
          if (!loopSucceeded) {
            disposeTileBitmaps(capturedTiles);
          }
        }

        const finalPlan = stalledEarly ? trimStitchPlanToTiles(plan, capturedTiles) : plan;
        const out = await assembleAndPersistTiles(
          request,
          finalPlan,
          capturedTiles,
          this.deps,
          context,
          signal,
          'container',
          'container',
        );

        return {
          captureId: request.id,
          assetIds: out.assetIds,
          sourceUrl: metrics?.url ?? scope.tabInfo.url,
          sourceTitle: metrics?.title ?? scope.tabInfo.title,
          cssDimensions: {
            width: Math.round(finalPlan.contentCssSize.width),
            height: Math.round(finalPlan.contentCssSize.height),
          },
          pixelDimensions: { width: out.totalWidth, height: out.totalHeight },
          devicePixelRatio: dpr,
          strategy: this.id,
          createdAt: getNow(this.deps, context),
          durationMs: Math.max(0, getNow(this.deps, context) - scope.startedAt),
          warnings: scope.warnings,
          tilesCount: capturedTiles.length,
        };
      },
    );
  }
}
