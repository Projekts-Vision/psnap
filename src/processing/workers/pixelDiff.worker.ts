import {
  computePixelDiff,
  type PixelDiffInput,
  type PixelDiffOptions,
  type PixelDiffResult,
} from './pixelDiff';

export interface PixelDiffWorkerRequest {
  readonly id: string;
  readonly input: {
    readonly a: ArrayBuffer;
    readonly widthA: number;
    readonly heightA: number;
    readonly b: ArrayBuffer;
    readonly widthB: number;
    readonly heightB: number;
  };
  readonly options?: PixelDiffOptions;
}

export interface PixelDiffWorkerResponse {
  readonly id: string;
  readonly ok: true;
  readonly result: Omit<PixelDiffResult, 'heatmapRgba'> & {
    readonly heatmapBuffer: ArrayBuffer | null;
  };
}

export interface PixelDiffWorkerErrorResponse {
  readonly id: string;
  readonly ok: false;
  readonly error: string;
}

export type PixelDiffWorkerReply = PixelDiffWorkerResponse | PixelDiffWorkerErrorResponse;

interface WorkerScopeLike {
  onmessage: ((event: MessageEvent<PixelDiffWorkerRequest>) => void) | null;
  postMessage(message: PixelDiffWorkerReply, transfer?: Transferable[]): void;
}

function isDedicatedWorkerScope(): boolean {
  return (
    typeof self !== 'undefined' &&
    typeof window === 'undefined' &&
    typeof (self as unknown as WorkerScopeLike).postMessage === 'function'
  );
}

// Register worker message listener only when executing inside a Web Worker context.
if (isDedicatedWorkerScope()) {
  const scope = self as unknown as WorkerScopeLike;
  scope.onmessage = (event: MessageEvent<PixelDiffWorkerRequest>) => {
    const req = event.data;
    try {
      const result = computePixelDiff(
        {
          a: new Uint8ClampedArray(req.input.a),
          widthA: req.input.widthA,
          heightA: req.input.heightA,
          b: new Uint8ClampedArray(req.input.b),
          widthB: req.input.widthB,
          heightB: req.input.heightB,
        },
        req.options,
      );

      let heatmapBuffer: ArrayBuffer | null = null;
      const transfer: Transferable[] = [];
      if (result.heatmapRgba) {
        const copy = new Uint8ClampedArray(result.heatmapRgba.byteLength);
        copy.set(result.heatmapRgba);
        heatmapBuffer = copy.buffer;
        transfer.push(heatmapBuffer);
      }

      const { heatmapRgba: _unused, ...rest } = result;
      void _unused;
      scope.postMessage(
        {
          id: req.id,
          ok: true,
          result: { ...rest, heatmapBuffer },
        },
        transfer,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Pixel diff worker failed';
      scope.postMessage({ id: req.id, ok: false, error: message });
    }
  };
}

export interface RunPixelDiffOptions extends PixelDiffOptions {
  readonly signal?: AbortSignal;
  /** Force running synchronously on the current thread (useful for tests/benchmarks). */
  readonly forceMainThread?: boolean;
}

let requestCounter = 0;

/**
 * Runs RGBA pixel diff in a Web Worker when supported, gracefully falling back
 * to the main thread in environments without Web Worker support (e.g. Vitest/Node).
 */
export async function runPixelDiff(
  input: PixelDiffInput,
  options: RunPixelDiffOptions = {},
): Promise<PixelDiffResult> {
  if (options.signal?.aborted) {
    throw new DOMException('Pixel diff aborted', 'AbortError');
  }

  const canUseWorker =
    !options.forceMainThread && typeof Worker === 'function' && typeof window !== 'undefined';

  if (!canUseWorker) {
    return computePixelDiff(input, options);
  }

  let worker: Worker | null = null;
  try {
    worker = new Worker(new URL('./pixelDiff.worker.ts', import.meta.url), {
      type: 'module',
    });
  } catch {
    return computePixelDiff(input, options);
  }

  const id = `diff_${++requestCounter}`;
  const copyA = new Uint8ClampedArray(input.a.byteLength);
  copyA.set(input.a);
  const copyB = new Uint8ClampedArray(input.b.byteLength);
  copyB.set(input.b);

  const workerOptions: PixelDiffOptions = {
    threshold: options.threshold,
    exact: options.exact,
    highlightColor: options.highlightColor,
    dimUnchanged: options.dimUnchanged,
    generateHeatmap: options.generateHeatmap,
  };

  return new Promise<PixelDiffResult>((resolve, reject) => {
    const activeWorker = worker;
    const cleanup = (): void => {
      activeWorker.onmessage = null;
      activeWorker.onerror = null;
      options.signal?.removeEventListener('abort', onAbort);
      activeWorker.terminate();
    };

    const onAbort = (): void => {
      cleanup();
      reject(new DOMException('Pixel diff aborted', 'AbortError'));
    };

    if (options.signal) {
      options.signal.addEventListener('abort', onAbort, { once: true });
    }

    activeWorker.onerror = (event: ErrorEvent) => {
      cleanup();
      // Fall back gracefully if module worker failed to spawn/execute.
      try {
        resolve(computePixelDiff(input, options));
      } catch (fallbackErr) {
        reject(
          fallbackErr instanceof Error
            ? fallbackErr
            : new Error(event.message || 'Pixel diff worker error'),
        );
      }
    };

    activeWorker.onmessage = (event: MessageEvent<PixelDiffWorkerReply>) => {
      const reply = event.data;
      if (!reply || reply.id !== id) return;
      cleanup();
      if (!reply.ok) {
        reject(new Error(reply.error));
        return;
      }
      const { heatmapBuffer, ...rest } = reply.result;
      resolve({
        ...rest,
        heatmapRgba: heatmapBuffer ? new Uint8ClampedArray(heatmapBuffer) : null,
      });
    };

    const message: PixelDiffWorkerRequest = {
      id,
      input: {
        a: copyA.buffer,
        widthA: input.widthA,
        heightA: input.heightA,
        b: copyB.buffer,
        widthB: input.widthB,
        heightB: input.heightB,
      },
      options: workerOptions,
    };

    activeWorker.postMessage(message, [copyA.buffer, copyB.buffer]);
  });
}
