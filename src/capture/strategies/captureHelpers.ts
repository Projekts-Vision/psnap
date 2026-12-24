/**
 * Shared pure helpers for capture strategies: cancellation, rate limiting,
 * clean-capture lifecycle, warning normalization, frame decoding, and persistence.
 */

import { PSNAP_ERROR_CODES, PSnapError } from '@/shared';
import { CdpEmulationSession, CdpUnavailableError } from '../emulation/CdpEmulationSession';
import type { StitchPlan, StitchPlanWarning } from '../stitching/StitchPlanner';
import {
  assembleTiles,
  type AssembledChunk,
  type CapturedTile,
  type TileFrameSource,
} from '../stitching/TileAssembler';
import type {
  CaptureContext,
  CaptureRequest,
  CaptureTabInfo,
  CaptureWarning,
  CaptureWarningCode,
  CapturedRawFrame,
  EngineCaptureContext,
  StrategyDependencies,
} from './types';

export function safeGetTabInfo(context: CaptureContext, tabId: number): Promise<CaptureTabInfo> {
  return context.getTabInfo(tabId).catch((): CaptureTabInfo => ({ tabId }));
}

export const DEFAULT_CAPTURE_INTERVAL_MS = 550;

export function assertNotAborted(signal: AbortSignal, stage?: string): void {
  if (signal.aborted) {
    throw new PSnapError({
      code: PSNAP_ERROR_CODES.CAPTURE_CANCELLED,
      message: stage ? `Capture cancelled during ${stage}.` : 'Capture cancelled.',
      recoverable: true,
    });
  }
}

export async function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return;
  if (signal?.aborted) {
    assertNotAborted(signal);
  }
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);

    const onAbort = () => {
      clearTimeout(timer);
      cleanup();
      reject(
        new PSnapError({
          code: PSNAP_ERROR_CODES.CAPTURE_CANCELLED,
          message: 'Capture cancelled during wait.',
          recoverable: true,
        }),
      );
    };

    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort);
    };

    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function getNow(deps: StrategyDependencies, context?: CaptureContext): number {
  if (deps.now) return deps.now();
  if (context) return context.now();
  return Date.now();
}

export function sleepWithAbort(
  deps: StrategyDependencies,
  ms: number,
  signal: AbortSignal,
): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return deps.sleep ? deps.sleep(ms, signal) : defaultSleep(ms, signal);
}

/**
 * Simple rate-limiter enforcing >= `minIntervalMs` between native `captureVisibleTab` calls.
 */
export function createCaptureRateLimiter(deps: StrategyDependencies): {
  wait(signal: AbortSignal): Promise<void>;
} {
  if (deps.rateLimiter) {
    return deps.rateLimiter;
  }
  const minInterval = Math.max(0, deps.minCaptureIntervalMs ?? DEFAULT_CAPTURE_INTERVAL_MS);
  let lastCaptureAt = -Infinity;

  return {
    async wait(signal: AbortSignal): Promise<void> {
      assertNotAborted(signal, 'rate-limit wait');
      if (minInterval <= 0) {
        lastCaptureAt = getNow(deps);
        return;
      }
      const now = getNow(deps);
      const elapsed = now - lastCaptureAt;
      if (elapsed < minInterval && Number.isFinite(lastCaptureAt)) {
        await sleepWithAbort(deps, minInterval - elapsed, signal);
      }
      lastCaptureAt = getNow(deps);
    },
  };
}

/**
 * Registers cleanup on EngineCaptureContext if available, AND returns the callback
 * so callers can also execute it idempotently in a local `finally` block.
 */
export function registerScopedCleanup(
  context: CaptureContext,
  cleanup: () => Promise<void> | void,
): () => Promise<void> {
  let done = false;
  const idempotent = async (): Promise<void> => {
    if (done) return;
    done = true;
    await cleanup();
  };
  const extended = context as EngineCaptureContext;
  if (typeof extended.registerCleanup === 'function') {
    extended.registerCleanup(idempotent);
  }
  return idempotent;
}

/**
 * Executes an optional pre-capture countdown delay.
 */
export async function runDelayIfNeeded(
  request: CaptureRequest,
  deps: StrategyDependencies,
  signal: AbortSignal,
): Promise<void> {
  const delayMs = request.delayMs ?? 0;
  if (delayMs <= 0) return;

  assertNotAborted(signal, 'countdown delay');
  if (deps.content.showCountdown) {
    await deps.content.showCountdown(request.tabId, delayMs, signal);
  } else {
    await sleepWithAbort(deps, delayMs, signal);
  }
  assertNotAborted(signal, 'countdown delay');
}

/**
 * Applies cleanCapture rules and returns an idempotent cleanup function.
 */
export async function prepareCleanCapture(
  request: CaptureRequest,
  deps: StrategyDependencies,
  context: CaptureContext,
): Promise<() => Promise<void>> {
  if (!request.cleanCapture) return async () => {};
  const hasWork =
    request.cleanCapture.hiddenSelectors.length > 0 || request.cleanCapture.freezeAnimations;
  if (!hasWork) return async () => {};

  const token = await deps.content.applyCleanCapture(request.tabId, request.cleanCapture);
  return registerScopedCleanup(context, async () => {
    await deps.content.restorePage(request.tabId, token);
  });
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) {
    throw new PSnapError({
      code: PSNAP_ERROR_CODES.CAPTURE_FAILED,
      message: 'Malformed image data URL returned from capture.',
      recoverable: true,
    });
  }
  const header = dataUrl.slice(0, commaIdx);
  const body = dataUrl.slice(commaIdx + 1);
  const mimeMatch = /data:([^;]+)/i.exec(header);
  const mimeType = mimeMatch?.[1] ?? 'image/png';
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

export function base64ToBlob(
  base64: string,
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp' = 'image/png',
): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

export async function defaultDecodeFrame(frame: CapturedRawFrame): Promise<TileFrameSource> {
  if (frame.kind === 'rgba') {
    return {
      kind: 'rgba',
      buffer: frame.buffer,
      width: frame.width,
      height: frame.height,
    };
  }
  if (frame.kind === 'bitmap') {
    return {
      kind: 'bitmap',
      bitmap: frame.bitmap,
      width: frame.width,
      height: frame.height,
    };
  }
  if (typeof createImageBitmap !== 'function') {
    throw new PSnapError({
      code: PSNAP_ERROR_CODES.OFFSCREEN_FAILED,
      message: 'createImageBitmap is unavailable; inject deps.decodeFrame for this environment.',
      recoverable: false,
    });
  }
  const blob = frame.kind === 'blob' ? frame.blob : dataUrlToBlob(frame.dataUrl);
  const bitmap = await createImageBitmap(blob);
  return {
    kind: 'bitmap',
    bitmap,
    width: frame.width ?? bitmap.width,
    height: frame.height ?? bitmap.height,
  };
}

export async function decodeRawFrame(
  frame: CapturedRawFrame,
  deps: StrategyDependencies,
): Promise<TileFrameSource> {
  return deps.decodeFrame ? deps.decodeFrame(frame) : defaultDecodeFrame(frame);
}

export async function persistRawFrame(
  captureId: string,
  frame: CapturedRawFrame,
  fallbackWidth: number,
  fallbackHeight: number,
  deps: StrategyDependencies,
  label?: string,
): Promise<{ assetId: string; width: number; height: number }> {
  const mimeType = frame.mimeType ?? 'image/png';
  const width = Math.max(1, Math.round(frame.width ?? fallbackWidth));
  const height = Math.max(1, Math.round(frame.height ?? fallbackHeight));

  if (frame.kind === 'rgba') {
    const { assetId } = await deps.browser.persistAsset({
      captureId,
      mimeType,
      width: frame.buffer.width,
      height: frame.buffer.height,
      rgba: frame.buffer,
      label,
    });
    return { assetId, width: frame.buffer.width, height: frame.buffer.height };
  }

  if (frame.kind === 'dataUrl') {
    const { assetId } = await deps.browser.persistAsset({
      captureId,
      mimeType,
      width,
      height,
      dataUrl: frame.dataUrl,
      label,
    });
    return { assetId, width, height };
  }

  if (frame.kind === 'blob') {
    const { assetId } = await deps.browser.persistAsset({
      captureId,
      mimeType,
      width,
      height,
      blob: frame.blob,
      label,
    });
    return { assetId, width, height };
  }

  const canvas = deps.canvasFactory
    ? deps.canvasFactory(width, height)
    : typeof OffscreenCanvas !== 'undefined'
      ? (new OffscreenCanvas(width, height) as unknown as {
          getContext(id: '2d'): { drawImage: CanvasRenderingContext2D['drawImage'] } | null;
          convertToBlob(opts?: { type?: string }): Promise<Blob>;
        })
      : null;

  if (!canvas || typeof canvas.convertToBlob !== 'function') {
    throw new PSnapError({
      code: PSNAP_ERROR_CODES.OFFSCREEN_FAILED,
      message: 'Cannot persist ImageBitmap frame without OffscreenCanvas or canvasFactory.',
      recoverable: false,
    });
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new PSnapError({
      code: PSNAP_ERROR_CODES.OFFSCREEN_FAILED,
      message: 'Failed to acquire 2D canvas context while encoding bitmap frame.',
      recoverable: true,
    });
  }
  ctx.drawImage(frame.bitmap, 0, 0, width, height, 0, 0, width, height);
  const blob = await canvas.convertToBlob({ type: mimeType });
  const { assetId } = await deps.browser.persistAsset({
    captureId,
    mimeType,
    width,
    height,
    blob,
    label,
  });
  return { assetId, width, height };
}

export async function persistChunks(
  captureId: string,
  chunks: readonly AssembledChunk[],
  deps: StrategyDependencies,
  labelPrefix?: string,
): Promise<string[]> {
  const assetIds: string[] = [];
  for (const chunk of chunks) {
    const label =
      chunks.length > 1 ? `${labelPrefix ?? 'tile'}-part-${chunk.chunkIndex + 1}` : labelPrefix;
    const { assetId } = await deps.browser.persistAsset({
      captureId,
      mimeType: chunk.mimeType,
      width: chunk.width,
      height: chunk.height,
      blob: chunk.blob,
      rgba: chunk.rgba,
      label,
      chunkIndex: chunk.chunkIndex,
      totalChunks: chunks.length,
    });
    assetIds.push(assetId);
  }
  return assetIds;
}

export function mapPlannerWarnings(warnings: readonly StitchPlanWarning[]): CaptureWarning[] {
  return warnings.map((w): CaptureWarning => {
    let code: CaptureWarningCode = 'DYNAMIC_CONTENT';
    switch (w.code) {
      case 'SEGMENTED_CANVAS_LIMIT':
        code = 'SEGMENTED_CANVAS';
        break;
      case 'SEGMENTED_MEMORY_BUDGET':
        code = 'MEMORY_PRESSURE';
        break;
      case 'TILE_CAP_REACHED':
        code = 'VIRTUALIZED_CONTAINER';
        break;
      case 'HORIZONTAL_OVERFLOW_CLAMPED':
      case 'ZERO_DIMENSION_CLAMPED':
        code = 'FALLBACK_USED';
        break;
    }
    return {
      code,
      message: w.message,
      recoverable: true,
      details: { plannerCode: w.code },
    };
  });
}

export function makeWarning(
  code: CaptureWarningCode,
  message: string,
  details?: Readonly<Record<string, unknown>>,
): CaptureWarning {
  return {
    code,
    message,
    recoverable: true,
    ...(details ? { details } : {}),
  };
}

export function fitsInViewport(
  rect: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
  viewportW: number,
  viewportH: number,
): boolean {
  return (
    rect.x >= -0.5 &&
    rect.y >= -0.5 &&
    rect.x + rect.width <= viewportW + 0.5 &&
    rect.y + rect.height <= viewportH + 0.5
  );
}

export interface CaptureRunScope {
  readonly startedAt: number;
  readonly warnings: CaptureWarning[];
  readonly tabInfo: CaptureTabInfo;
  registerCleanup(fn: () => Promise<void> | void): void;
  pushWarning(warning: CaptureWarning): void;
}

/**
 * Shared strategy lifecycle: delay -> cleanCapture -> hideOverlay -> optional saveScrollTree,
 * executing guaranteed LIFO cleanup in `finally` regardless of success, error, or abort.
 */
export async function withCaptureLifecycle<T>(
  request: CaptureRequest,
  deps: StrategyDependencies,
  context: CaptureContext,
  signal: AbortSignal,
  stageLabel: string,
  options: { saveScrollTree?: boolean; hideOverlay?: boolean; skipDelayAndClean?: boolean },
  fn: (scope: CaptureRunScope) => Promise<T>,
): Promise<T> {
  const startedAt = getNow(deps, context);
  const warnings: CaptureWarning[] = [];
  const cleanups: Array<() => Promise<void>> = [];

  const registerCleanup = (cleanup: () => Promise<void> | void) => {
    cleanups.push(registerScopedCleanup(context, cleanup));
  };
  const pushWarning = (warning: CaptureWarning) => {
    warnings.push(warning);
    context.emitWarning(warning);
  };

  try {
    assertNotAborted(signal, `${stageLabel} prepare`);
    if (!options.skipDelayAndClean) {
      await runDelayIfNeeded(request, deps, signal);
      cleanups.push(await prepareCleanCapture(request, deps, context));
    }
    if (options.hideOverlay !== false) {
      await deps.content.hideOverlay(request.tabId);
      registerCleanup(async () => {
        await deps.content.restoreOverlay(request.tabId);
      });
    }
    if (options.saveScrollTree) {
      const scrollToken = await deps.content.saveScrollTree(request.tabId);
      registerCleanup(async () => {
        await deps.content.restoreScrollTree(request.tabId, scrollToken);
      });
    }
    const tabInfo = await safeGetTabInfo(context, request.tabId);
    return await fn({ startedAt, warnings, tabInfo, registerCleanup, pushWarning });
  } finally {
    for (let i = cleanups.length - 1; i >= 0; i--) {
      try {
        await cleanups[i]();
      } catch (err) {
        pushWarning(
          makeWarning(
            'SCROLL_RESTORE_PARTIAL',
            err instanceof Error ? err.message : 'Non-fatal cleanup warning during restore.',
            { reason: 'CLEANUP_ERROR' },
          ),
        );
      }
    }
  }
}

/**
 * Safely closes any decoded ImageBitmaps held inside capturedTiles (zero bitmap leaks on abort/error).
 */
export function disposeTileBitmaps(tiles: readonly CapturedTile[]): void {
  for (const tile of tiles) {
    if (tile.frame.kind === 'bitmap' && typeof tile.frame.bitmap.close === 'function') {
      try {
        tile.frame.bitmap.close();
      } catch {
        // Ignore already-closed bitmap.
      }
    }
  }
}

/**
 * Trims a StitchPlan down to the bounding box covered by actually captured tiles
 * (prevents trailing blank whitespace when virtualized-list stall breaks early).
 */
export function trimStitchPlanToTiles(
  plan: StitchPlan,
  capturedTiles: readonly CapturedTile[],
): StitchPlan {
  if (capturedTiles.length === 0 || capturedTiles.length >= plan.tiles.length) {
    return plan;
  }
  const capturedSet = new Set(capturedTiles.map((t) => t.tileIndex));
  const keptTiles = plan.tiles.filter((t) => capturedSet.has(t.index));
  if (keptTiles.length === 0) return plan;

  const trimmedW = Math.max(1, ...keptTiles.map((t) => t.destRect.x + t.destRect.width));
  const trimmedH = Math.max(1, ...keptTiles.map((t) => t.destRect.y + t.destRect.height));
  const dpr = plan.devicePixelRatio || 1;
  const keptChunks = plan.chunks
    .filter((c) => c.rasterRect.x < trimmedW && c.rasterRect.y < trimmedH)
    .map((c) => {
      const width = Math.max(1, Math.min(c.rasterRect.width, trimmedW - c.rasterRect.x));
      const height = Math.max(1, Math.min(c.rasterRect.height, trimmedH - c.rasterRect.y));
      return {
        ...c,
        rasterRect: { ...c.rasterRect, width, height },
        cssRect: {
          x: c.rasterRect.x / dpr,
          y: c.rasterRect.y / dpr,
          width: width / dpr,
          height: height / dpr,
        },
        estimatedBytes: width * height * 4,
      };
    });
  const keptChunkIds = new Set(keptChunks.map((c) => c.chunkIndex));
  const keptOps = plan.drawOps.filter(
    (op) => capturedSet.has(op.tileIndex) && keptChunkIds.has(op.chunkIndex),
  );

  return {
    ...plan,
    contentCssSize: {
      width: Math.max(1, trimmedW / dpr),
      height: Math.max(1, trimmedH / dpr),
    },
    totalRasterSize: { width: trimmedW, height: trimmedH },
    tiles: keptTiles,
    chunks: keptChunks,
    drawOps: keptOps,
    segmented: keptChunks.length > 1,
  };
}

/**
 * Runs a CDP emulation callback with guaranteed detach and honest unavailable/permission fallback.
 */
export async function withCdpSession<T>(
  request: CaptureRequest,
  deps: StrategyDependencies,
  context: CaptureContext,
  scope: CaptureRunScope,
  unavailableMessage: string,
  fn: (cdp: CdpEmulationSession) => Promise<T>,
): Promise<T> {
  const session = deps.cdpSessionFactory
    ? deps.cdpSessionFactory(request.tabId)
    : new CdpEmulationSession(request.tabId);
  scope.registerCleanup(async () => {
    await session.detach();
  });

  try {
    return await session.run(fn);
  } catch (err) {
    if (err instanceof CdpUnavailableError) {
      const w = makeWarning('EMULATION_UNAVAILABLE', unavailableMessage);
      context.emitWarning(w);
      throw new PSnapError({
        code: PSNAP_ERROR_CODES.PERMISSION_DENIED,
        message: w.message,
        recoverable: true,
        details: { warningCode: 'EMULATION_UNAVAILABLE', cdpCode: err.code },
        cause: err,
      });
    }
    throw err;
  }
}

/**
 * Stitches captured tiles according to a StitchPlan and persists resulting chunk asset(s).
 */
export async function assembleAndPersistTiles(
  request: CaptureRequest,
  plan: StitchPlan,
  capturedTiles: readonly CapturedTile[],
  deps: StrategyDependencies,
  context: CaptureContext,
  signal: AbortSignal,
  label: string,
  stageLabel: string,
  preferRgbaWhenNoCanvas = true,
  plannedFrameSize?: { readonly width: number; readonly height: number },
): Promise<{
  assetIds: string[];
  totalWidth: number;
  totalHeight: number;
}> {
  let assembled;
  try {
    assertNotAborted(signal, `${stageLabel} stitch`);
    context.reportProgress({
      status: 'processing',
      phase: 'stitching',
      percent: 82,
      completedTiles: capturedTiles.length,
      totalTiles: plan.tiles.length,
      message: plan.segmented
        ? `Stitching ${plan.chunks.length} segmented chunks`
        : `Stitching ${label}`,
    });

    const allRgba = capturedTiles.length > 0 && capturedTiles.every((t) => t.frame.kind === 'rgba');
    const useRgba = preferRgbaWhenNoCanvas && allRgba && !deps.canvasFactory;

    assembled = await assembleTiles(plan, capturedTiles, {
      outputFormat: useRgba ? 'rgba' : 'png',
      canvasFactory: deps.canvasFactory,
      plannedFrameSize,
      closeBitmapsAfterDraw: true,
    });
  } catch (err) {
    disposeTileBitmaps(capturedTiles);
    throw err;
  }

  context.reportProgress({
    status: 'persisting',
    phase: 'persisting',
    percent: 94,
    completedTiles: capturedTiles.length,
    totalTiles: plan.tiles.length,
    message: `Saving ${label} capture`,
  });

  const assetIds = await persistChunks(request.id, assembled.chunks, deps, label);
  return {
    assetIds,
    totalWidth: assembled.totalWidth,
    totalHeight: assembled.totalHeight,
  };
}

export interface PlannedScrollCaptureOptions {
  readonly label: string;
  readonly phase: string;
  readonly settlePerTile?: boolean;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly dpr: number;
}

/**
 * Shared scroll-and-stitch capture loop for FullPage and multi-tile Region captures:
 * hides fixed/sticky elements after tile 0, records actual scroll positions,
 * disposes decoded bitmaps on abort/error, and stitches/persists chunks.
 */
export async function captureAndAssembleScrollPlan(
  request: CaptureRequest,
  plan: StitchPlan,
  deps: StrategyDependencies,
  context: CaptureContext,
  signal: AbortSignal,
  scope: CaptureRunScope,
  options: PlannedScrollCaptureOptions,
): Promise<{
  assetIds: string[];
  totalWidth: number;
  totalHeight: number;
}> {
  const rateLimiter = createCaptureRateLimiter(deps);
  const capturedTiles: CapturedTile[] = [];
  let fixedHidden = false;
  let loopSucceeded = false;

  try {
    for (const tile of plan.tiles) {
      assertNotAborted(signal, `${options.label} tile ${tile.index + 1}/${plan.tiles.length}`);

      if (tile.suppressFixedElements && !fixedHidden) {
        await deps.content.setFixedElementsHidden(request.tabId, true);
        fixedHidden = true;
        scope.registerCleanup(async () => {
          await deps.content.setFixedElementsHidden(request.tabId, false);
        });
      }

      const actualScroll = await deps.content.scrollTo(request.tabId, tile.scrollX, tile.scrollY);
      if (options.settlePerTile) {
        await deps.content.waitForPageSettle(request.tabId, {
          waitFonts: false,
          triggerLazyImages: true,
          timeoutMs: 1_500,
        });
      }
      await rateLimiter.wait(signal);

      const rawFrame = await deps.browser.captureVisibleTab(request.tabId, { format: 'png' });
      capturedTiles.push({
        tileIndex: tile.index,
        frame: await decodeRawFrame(rawFrame, deps),
        actualScrollX: actualScroll.x,
        actualScrollY: actualScroll.y,
      });

      const done = tile.index + 1;
      context.reportProgress({
        status: 'capturing',
        phase: options.phase,
        percent: Math.round(10 + (done / plan.tiles.length) * 65),
        completedTiles: done,
        totalTiles: plan.tiles.length,
        message: `Captured ${options.label} tile ${done} of ${plan.tiles.length}`,
      });
    }
    loopSucceeded = true;
  } finally {
    if (fixedHidden) {
      await deps.content.setFixedElementsHidden(request.tabId, false);
    }
    if (!loopSucceeded) {
      disposeTileBitmaps(capturedTiles);
    }
  }

  return assembleAndPersistTiles(
    request,
    plan,
    capturedTiles,
    deps,
    context,
    signal,
    options.label,
    options.label,
    true,
    {
      width: Math.max(1, Math.round(options.viewportWidth * options.dpr)),
      height: Math.max(1, Math.round(options.viewportHeight * options.dpr)),
    },
  );
}

/**
 * Shared CDP full-page vertical slicing loop ensuring tall high-DPR shots
 * respect `maxCanvasSide` and persist `chunkIndex` + `totalChunks`.
 */
export async function captureCdpFullPageSlices(
  request: CaptureRequest,
  cdp: CdpEmulationSession,
  targetCssW: number,
  targetCssH: number,
  dpr: number,
  maxSide: number,
  labelPrefix: string,
  deps: StrategyDependencies,
  signal: AbortSignal,
  scope: CaptureRunScope,
): Promise<string[]> {
  const maxCssSliceH = Math.max(1, Math.floor(maxSide / dpr));
  const totalSlices = Math.max(1, Math.ceil(targetCssH / maxCssSliceH));
  if (totalSlices > 1) {
    scope.pushWarning(
      makeWarning(
        'SEGMENTED_CANVAS',
        `Full-page capture for ${labelPrefix} (${Math.round(targetCssW * dpr)}x${Math.round(targetCssH * dpr)}px) exceeded ${maxSide}px; segmented into ${totalSlices} slices.`,
      ),
    );
  }

  const assetIds: string[] = [];
  let sliceIdx = 0;
  for (let y = 0; y < targetCssH; y += maxCssSliceH) {
    assertNotAborted(signal, `${labelPrefix} slice ${sliceIdx + 1}`);
    const sliceH = Math.min(maxCssSliceH, targetCssH - y);
    const shot = await cdp.captureScreenshot({
      format: 'png',
      captureBeyondViewport: true,
      fromSurface: true,
      clip: { x: 0, y, width: targetCssW, height: sliceH, scale: 1 },
    });
    const { assetId } = await deps.browser.persistAsset({
      captureId: request.id,
      mimeType: 'image/png',
      width: Math.round(targetCssW * dpr),
      height: Math.round(sliceH * dpr),
      blob: base64ToBlob(shot.data, 'image/png'),
      label: totalSlices > 1 ? `${labelPrefix}-part-${sliceIdx + 1}` : labelPrefix,
      chunkIndex: sliceIdx,
      totalChunks: totalSlices,
    });
    assetIds.push(assetId);
    sliceIdx++;
  }
  return assetIds;
}
