export const MIN_CAPTURE_INTERVAL_MS = 550; // Safe margin below Chrome MAX_CAPTURE_VISIBLE_TAB_PER_SECOND (2/sec)

export interface CaptureRateLimiterOptions {
  minIntervalMs?: number;
  now?: () => number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Capture cancelled.', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(new DOMException('Capture cancelled.', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Serializes captureVisibleTab calls with >=550ms spacing to avoid Chrome quota errors.
 */
export class CaptureRateLimiter {
  private readonly minIntervalMs: number;
  private readonly now: () => number;
  private readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  private lastCaptureAt = 0;
  private chain: Promise<void> = Promise.resolve();

  constructor(options: CaptureRateLimiterOptions = {}) {
    this.minIntervalMs = Math.max(550, options.minIntervalMs ?? MIN_CAPTURE_INTERVAL_MS);
    this.now = options.now ?? (() => Date.now());
    this.sleep = options.sleep ?? defaultSleep;
  }

  getLastCaptureAt(): number {
    return this.lastCaptureAt;
  }

  /**
   * Reserves the next capture slot without running a task (compatible with CaptureRateLimiterLike).
   */
  wait(signal?: AbortSignal): Promise<void> {
    return this.schedule(async () => undefined, signal);
  }

  schedule<T>(task: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    const run = async (): Promise<T> => {
      if (signal?.aborted) {
        throw new DOMException('Capture cancelled.', 'AbortError');
      }
      const elapsed = this.now() - this.lastCaptureAt;
      const waitMs = this.lastCaptureAt > 0 ? Math.max(0, this.minIntervalMs - elapsed) : 0;
      if (waitMs > 0) {
        await this.sleep(waitMs, signal);
      }
      if (signal?.aborted) {
        throw new DOMException('Capture cancelled.', 'AbortError');
      }
      this.lastCaptureAt = this.now();
      return task();
    };

    const result = this.chain.then(run, run);
    this.chain = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
}
