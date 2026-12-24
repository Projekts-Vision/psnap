import { encodeCanvas, type ExportImageFormat } from '@/export/encoders/ImageEncoders';
import {
  createImageDataSafe,
  createRasterCanvas,
  get2DContext,
} from '@/processing/raster/ImageOps';
import { checkCanvasSafety, computeTileGrid } from '@/processing/raster/MemoryGuard';

export interface ExportWorkerTilePayload {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly rgba: ArrayBuffer;
}

export interface ExportWorkerRequest {
  readonly id: string;
  readonly type: 'assemble-and-encode';
  readonly width: number;
  readonly height: number;
  readonly format: ExportImageFormat;
  readonly quality?: number;
  readonly filename?: string;
  readonly tiles: readonly ExportWorkerTilePayload[];
}

export interface ExportWorkerCancelRequest {
  readonly id: string;
  readonly type: 'cancel';
}

export type ExportWorkerInbound = ExportWorkerRequest | ExportWorkerCancelRequest;

export interface ExportWorkerProgress {
  readonly id: string;
  readonly type: 'progress';
  readonly completed: number;
  readonly total: number;
  readonly fraction: number;
  readonly stage: 'stitching' | 'encoding';
}

export interface ExportWorkerDone {
  readonly id: string;
  readonly type: 'done';
  readonly blob: Blob;
  readonly mimeType: string;
  readonly filename: string;
  readonly width: number;
  readonly height: number;
  readonly byteSize: number;
}

export interface ExportWorkerError {
  readonly id: string;
  readonly type: 'error';
  readonly error: string;
  readonly cancelled: boolean;
}

export type ExportWorkerOutbound = ExportWorkerProgress | ExportWorkerDone | ExportWorkerError;

interface ExportWorkerScopeLike {
  onmessage: ((event: MessageEvent<ExportWorkerInbound>) => void) | null;
  postMessage(message: ExportWorkerOutbound): void;
}

function isDedicatedWorkerScope(): boolean {
  return (
    typeof self !== 'undefined' &&
    typeof window === 'undefined' &&
    typeof (self as unknown as ExportWorkerScopeLike).postMessage === 'function'
  );
}

const activeJobs = new Map<string, AbortController>();

async function handleAssembleAndEncode(
  req: ExportWorkerRequest,
  post: (msg: ExportWorkerOutbound) => void,
): Promise<void> {
  const controller = new AbortController();
  activeJobs.set(req.id, controller);

  try {
    const safety = checkCanvasSafety(req.width, req.height, 1);
    if (safety.exceedsSide || safety.exceedsArea) {
      throw new Error(
        `Target export canvas ${req.width}x${req.height} exceeds safe OffscreenCanvas bounds: ${safety.reason ?? 'limit exceeded'}`,
      );
    }

    const canvas = createRasterCanvas(req.width, req.height);
    try {
      const ctx = get2DContext(canvas);
      const total = req.tiles.length;
      for (let i = 0; i < total; i += 1) {
        if (controller.signal.aborted) {
          post({ id: req.id, type: 'error', error: 'Export cancelled', cancelled: true });
          return;
        }
        const tile = req.tiles[i];
        const data = new Uint8ClampedArray(tile.rgba);
        const imageData = createImageDataSafe(data, tile.width, tile.height);
        ctx.putImageData(imageData, tile.x, tile.y);
        post({
          id: req.id,
          type: 'progress',
          completed: i + 1,
          total,
          fraction: total === 0 ? 0.85 : ((i + 1) / total) * 0.85,
          stage: 'stitching',
        });
      }

      if (controller.signal.aborted) {
        post({ id: req.id, type: 'error', error: 'Export cancelled', cancelled: true });
        return;
      }

      post({
        id: req.id,
        type: 'progress',
        completed: total,
        total,
        fraction: 0.9,
        stage: 'encoding',
      });

      const encoded = await encodeCanvas(canvas, {
        format: req.format,
        quality: req.quality,
        filename: req.filename,
      });

      post({
        id: req.id,
        type: 'done',
        blob: encoded.blob,
        mimeType: encoded.mimeType,
        filename: encoded.filename,
        width: encoded.width,
        height: encoded.height,
        byteSize: encoded.byteSize,
      });
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  } catch (err) {
    post({
      id: req.id,
      type: 'error',
      error: err instanceof Error ? err.message : 'Export worker failed',
      cancelled: controller.signal.aborted,
    });
  } finally {
    activeJobs.delete(req.id);
  }
}

if (isDedicatedWorkerScope()) {
  const scope = self as unknown as ExportWorkerScopeLike;
  scope.onmessage = (event: MessageEvent<ExportWorkerInbound>) => {
    const msg = event.data;
    if (msg.type === 'cancel') {
      activeJobs.get(msg.id)?.abort();
      return;
    }
    void handleAssembleAndEncode(msg, (out) => scope.postMessage(out));
  };
}

export interface RunExportWorkerOptions {
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: ExportWorkerProgress) => void;
  readonly forceMainThread?: boolean;
}

let exportJobSeq = 0;

/**
 * Assembles and encodes exported tiles in an OffscreenCanvas Web Worker when available,
 * reporting progress and supporting AbortSignal cancellation with main-thread fallback.
 */
export async function runExportWorker(
  input: Omit<ExportWorkerRequest, 'id' | 'type'>,
  options: RunExportWorkerOptions = {},
): Promise<ExportWorkerDone> {
  if (options.signal?.aborted) {
    throw new DOMException('Export cancelled', 'AbortError');
  }

  const id = `export_${++exportJobSeq}`;
  const req: ExportWorkerRequest = { id, type: 'assemble-and-encode', ...input };

  const canUseWorker =
    !options.forceMainThread &&
    typeof Worker === 'function' &&
    typeof OffscreenCanvas !== 'undefined' &&
    typeof window !== 'undefined';

  const runOnMainThread = async (): Promise<ExportWorkerDone> => {
    let result: ExportWorkerDone | null = null;
    let failure: string | null = null;
    const onAbort = (): void => {
      activeJobs.get(id)?.abort();
    };
    options.signal?.addEventListener('abort', onAbort, { once: true });
    try {
      await handleAssembleAndEncode(req, (msg) => {
        if (msg.type === 'progress') options.onProgress?.(msg);
        else if (msg.type === 'done') result = msg;
        else failure = msg.error;
      });
    } finally {
      options.signal?.removeEventListener('abort', onAbort);
    }
    if (result) return result;
    throw new Error(failure ?? 'Export failed');
  };

  if (!canUseWorker) {
    return runOnMainThread();
  }

  let worker: Worker;
  try {
    worker = new Worker(new URL('./export.worker.ts', import.meta.url), {
      type: 'module',
    });
  } catch {
    return runOnMainThread();
  }

  // Clone tile buffers before transferring so main-thread fallback keeps intact pixels on worker error.
  const workerTiles: ExportWorkerTilePayload[] = req.tiles.map((t) => ({
    ...t,
    rgba: t.rgba.slice(0),
  }));
  const workerReq: ExportWorkerRequest = { ...req, tiles: workerTiles };

  return new Promise<ExportWorkerDone>((resolve, reject) => {
    const cleanup = (): void => {
      worker.onmessage = null;
      worker.onerror = null;
      options.signal?.removeEventListener('abort', onAbort);
      worker.terminate();
    };

    const onAbort = (): void => {
      worker.postMessage({ id, type: 'cancel' } satisfies ExportWorkerCancelRequest);
      cleanup();
      reject(new DOMException('Export cancelled', 'AbortError'));
    };

    options.signal?.addEventListener('abort', onAbort, { once: true });

    worker.onerror = () => {
      cleanup();
      if (options.signal?.aborted) {
        reject(new DOMException('Export cancelled', 'AbortError'));
        return;
      }
      void runOnMainThread().then(resolve, reject);
    };

    worker.onmessage = (event: MessageEvent<ExportWorkerOutbound>) => {
      const msg = event.data;
      if (!msg || msg.id !== id) return;
      if (msg.type === 'progress') {
        options.onProgress?.(msg);
      } else if (msg.type === 'done') {
        cleanup();
        resolve(msg);
      } else {
        cleanup();
        reject(new Error(msg.error));
      }
    };

    const transfer = workerTiles.map((t) => t.rgba);
    worker.postMessage(workerReq, transfer);
  });
}

export { computeTileGrid };
