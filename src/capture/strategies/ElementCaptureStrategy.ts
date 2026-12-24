/**
 * Smart Element Capture strategy:
 * - Scrolls target element into view
 * - Respects CSS transforms (`visualRect`) and padding/clipping metadata
 * - Delegates DPR-exact crop/stitch to RegionCaptureStrategy
 * - Detects cross-origin iframes and gracefully falls back to region bounds (never bypasses SOP)
 */

import { PSNAP_ERROR_CODES, PSnapError } from '@/shared';
import { RegionCaptureStrategy } from './RegionCaptureStrategy';
import { getNow, makeWarning, withCaptureLifecycle } from './captureHelpers';
import type {
  CaptureContext,
  CaptureRequest,
  CaptureResult,
  CaptureStrategy,
  StrategyDependencies,
} from './types';

export class ElementCaptureStrategy implements CaptureStrategy {
  readonly id = 'element';
  private readonly regionStrategy: RegionCaptureStrategy;

  constructor(private readonly deps: StrategyDependencies) {
    this.regionStrategy = new RegionCaptureStrategy(deps);
  }

  async supports(request: CaptureRequest): Promise<boolean> {
    return request.mode === 'element' && Boolean(request.elementSelector || request.region);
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
      'element',
      { hideOverlay: false, saveScrollTree: true },
      async (scope) => {
        if (!request.elementSelector) {
          if (!request.region) {
            throw new PSnapError({
              code: PSNAP_ERROR_CODES.VALIDATION_FAILED,
              message: 'Element capture requires either elementSelector or fallback region bounds.',
              recoverable: true,
            });
          }
          const fallback = await this.regionStrategy.capture(
            { ...request, mode: 'region', delayMs: 0, cleanCapture: undefined },
            context,
            signal,
          );
          return {
            ...fallback,
            strategy: this.id,
            durationMs: Math.max(0, getNow(this.deps, context) - scope.startedAt),
          };
        }

        const elementInfo =
          (await this.deps.content.scrollElementIntoView(request.tabId, request.elementSelector)) ??
          (await this.deps.content.getElementInfo(request.tabId, request.elementSelector));

        if (!elementInfo) {
          if (request.region) {
            scope.pushWarning(
              makeWarning(
                'FALLBACK_USED',
                `Element "${request.elementSelector}" was not found; fell back to region bounds.`,
                { reason: 'ELEMENT_NOT_FOUND_FALLBACK' },
              ),
            );
            const fallback = await this.regionStrategy.capture(
              { ...request, mode: 'region', delayMs: 0, cleanCapture: undefined },
              context,
              signal,
            );
            return {
              ...fallback,
              strategy: this.id,
              durationMs: Math.max(0, getNow(this.deps, context) - scope.startedAt),
              warnings: [...scope.warnings, ...fallback.warnings],
            };
          }
          throw new PSnapError({
            code: PSNAP_ERROR_CODES.NOT_FOUND,
            message: `Target element "${request.elementSelector}" could not be found.`,
            recoverable: true,
          });
        }

        if (elementInfo.isCrossOriginIframe) {
          scope.pushWarning(
            makeWarning(
              'CROSS_ORIGIN_FRAME',
              'Target is a cross-origin iframe. Captured its visible outer region without bypassing same-origin restrictions.',
            ),
          );
        }
        if (elementInfo.hasTransform) {
          scope.pushWarning(
            makeWarning(
              'DYNAMIC_CONTENT',
              'Element has CSS transforms; used transformed visual bounding box.',
              { reason: 'ELEMENT_TRANSFORM_BOUNDS' },
            ),
          );
        }
        if (elementInfo.isClipped) {
          scope.pushWarning(
            makeWarning(
              'DYNAMIC_CONTENT',
              'Element is clipped by an ancestor overflow or clip-path.',
              { reason: 'ELEMENT_CLIPPED' },
            ),
          );
        }

        const targetRect = elementInfo.visualRect ?? elementInfo.rect;
        if (targetRect.width <= 0 || targetRect.height <= 0) {
          throw new PSnapError({
            code: PSNAP_ERROR_CODES.CAPTURE_FAILED,
            message: `Target element "${request.elementSelector}" has zero visible dimensions.`,
            recoverable: true,
          });
        }

        const result = await this.regionStrategy.capture(
          { ...request, mode: 'region', region: targetRect, delayMs: 0, cleanCapture: undefined },
          context,
          signal,
        );
        return {
          ...result,
          strategy: this.id,
          durationMs: Math.max(0, getNow(this.deps, context) - scope.startedAt),
          warnings: [...scope.warnings, ...result.warnings],
        };
      },
    );
  }
}
